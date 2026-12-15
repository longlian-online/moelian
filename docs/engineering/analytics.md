# 阅读统计与多粒度聚合架构设计

本文档定义 Moelian 匿名阅读统计子系统的端到端架构：主站埋点采集、跨端契约、明细月度分区落盘、`Hour` / `Day` / `Week` 三层集合化增量预聚合、跨时段延迟完读级联修补，以及贪心时间片混合查询引擎。

关联专题：

- [analytics-partitioning.md](./analytics-partitioning.md) — `AnalyticsEvent` 月度 `RANGE` 分区结构、续建规范与 Prisma 漂移红线
- [scheduled-jobs.md](./scheduled-jobs.md) — 定时任务顶层执行器（`JobRunnerService`）、Redis 分布式锁与手动触发契约

## 一、模块定位与端到端拓扑

阅读统计模块在不追踪个人身份的前提下，支撑三类核心业务能力：

1. **公开端实时热榜**：`GET /public/works/popular` 基于过去 24 个已完成整点小时的阅读与完读热度排序。
2. **管理端数据分析看板**：提供全站总览与按日趋势（`GET /admin/analytics/overview`）、实时待发脉冲（`GET /admin/analytics/pulse`）、作品阅读排行（`GET /admin/analytics/works`）、单作品趋势（`GET /admin/analytics/works/{id}`）及章节统计明细（`GET /admin/analytics/works/{id}/chapters`），支持最长 366 天自然日区间查询。
3. **后台作品库与章节累计计数**：为后台作品列表/详情（`viewCount`、`chapterViewCount` 及按阅读量排序分页）与章节管理列表提供全历史累计加最新实时尾部的阅读计数。

```mermaid
flowchart TB
  subgraph Main["apps/main (公开阅读主站)"]
    UA["useAnalytics.ts (详情 / 章节尝试 / 30s 停留心跳 / 搜索 / 分享)"]
  end

  subgraph ApiIngest["apps/api 写入链路"]
    PAC["PublicAnalyticsController (POST /public/analytics/events)"]
    AIS["AnalyticsIngestService (event_id 幂等 + 已发布实体校验)"]
  end

  subgraph Storage["@moelian/db (PostgreSQL 17)"]
    AE["AnalyticsEvent (北京时间自然月 RANGE 分区明细表)"]
    ARB["AnalyticsRollupBucket (Hour / Day / Week 已物化桶账本)"]
    AWM["AnalyticsWorkMetric (作品与章节 7 项指标三层预聚合)"]
    ASM["AnalyticsStayMetric (按桶与 visit_id 停留时长三层预聚合)"]
    AKM["AnalyticsKeywordMetric (按桶与归一化词热搜三层预聚合)"]
    WHM["WorkHourlyMetric (公开端 24h 热榜轻量小时投影)"]
  end

  subgraph Jobs["apps/api 定时聚合链路"]
    WMS["WorkMetricsScheduler (hourly :05 / daily 00:10 / weekly 周一 00:15)"]
    AMS["AnalyticsMetricsService (集合化上卷 + 缺桶自愈 + 延迟完读级联修补)"]
  end

  subgraph Query["apps/api 查询链路"]
    AQS["AnalyticsQueryService + AnalyticsMapper"]
    AR["AnalyticsRepository + analytics-rollup.helper.ts"]
    AAC["AdminAnalyticsController (/admin/analytics/*)"]
    WS["WorksService / ChaptersService (后台累计阅读计数与热榜)"]
  end

  UA -->|"异步 POST"| PAC --> AIS --> AE
  WMS -->|"JobRunnerService + Redis 锁"| AMS
  AE -->|"整点小时提取"| AMS
  AMS -->|"写入 / 级联刷新"| AWM & ASM & AKM & ARB & WHM
  AAC --> AQS --> AR
  WS --> AQS
  WHM -->|"过去 24 整点小时"| WS
  ARB -->|"1. 加载有效覆盖桶"| AR
  AWM & ASM & AKM -->|"2. Week -> Day -> Hour 命中"| AR
  AE -->|"3. 未覆盖实时尾部 (< 1h 分区裁剪)"| AR
```

## 二、埋点事件模型与采集契约

契约单一真源位于 `packages/contracts/src/public/analytics.ts`（`POST /public/analytics/events`，请求体上限 `64 KiB`，响应 `204 No Content`）。所有事件均携带客户端生成的 `eventId`（UUIDv7），服务端按 `event_id` 索引幂等去重。

### 1. 事件分类与落盘映射

| 类别         | `event_type` 落盘值               | `work_id` / `chapter_id`    | 关联标识与扩展载荷                                          | 采集触发时机（`apps/main/app/composables/useAnalytics.ts`）                                        |
| ------------ | --------------------------------- | --------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 作品详情访问 | `work_detail_view`                | 必填 / `NULL`               | 禁止携带阅读尝试与会话 ID；`properties` 仅允许数值或布尔    | 作品详情加载成功且匹配当前路由时记录一次                                                           |
| 章节进入     | `chapter_view`                    | 服务端由章节反查作品 / 必填 | 成对携带 `readingAttemptId` 与 `readingSessionId`           | 章节加载成功时生成新 `readingAttemptId`，同标签页连续切章复用 30 分钟滑动 `readingSessionId`       |
| 章节读完     | `chapter_complete`                | 服务端由章节反查作品 / 必填 | 必填同一阅读过程的 `readingAttemptId` 与 `readingSessionId` | 阅读进度首次触底时上报，单次挂载最多触发一次                                                       |
| 作品分享点击 | `moelian.work_share_click`        | 可选 / 可选                 | 正式 ID 落列，同时兼容历史 `properties.workId`              | 点击作品或章节分享按钮                                                                             |
| 小说选段分享 | `moelian.novel_quote_share_click` | 可选 / 可选                 | 正式 ID 落列，同时兼容历史 `properties.chapterId`           | 生成或复制小说选段分享卡片（不采集正文内容）                                                       |
| 站点活跃停留 | `moelian.site_stay`               | `NULL` / `NULL`             | `properties: { siteVisitId: uuid, durationMs: int > 0 }`    | 单次页面加载共用一个 `siteVisitId`，仅统计前台可见且有交互的活跃时长，每 30s 及隐藏/离开时分段上报 |
| 站内搜索提交 | `moelian.search_submit`           | `NULL` / `NULL`             | `properties: { keyword: trim 1..100 }`                      | 用户主动提交非空搜索词                                                                             |

### 2. 写入边界与隐私保护

- **已发布实体守卫**：`AnalyticsIngestService` 对 `detail`、`chapter`、`chapter_complete` 事件实时校验目标作品及章节处于 `Published` 且未软删除状态，不存在或未发布返回 `404 NOT_FOUND`，防止草稿预览污染线上阅读指标。
- **最小化采集**：通用自定义扩展字段 `AnalyticsEventPropertiesSchema` 最多允许 16 个键值且仅接受 `number | boolean`，从协议层阻断自由文本隐私落库。

## 三、存储模型与多粒度聚合表设计

为消除长周期查询对 `AnalyticsEvent` 百万级原始行与高频 `site_stay` JSONB 心跳的全表扫描，系统在保留 `AnalyticsEvent` 分区明细真源的基础上，构建 `Hour`、`Day`、`Week` 三层同构预聚合模型。

```mermaid
erDiagram
  AnalyticsEvent {
    bigint id PK
    timestamptz received_at PK
    uuid event_id
    string event_type
    int work_id
    int chapter_id
    uuid reading_attempt_id
    uuid reading_session_id
    jsonb properties
  }

  AnalyticsRollupBucket {
    AnalyticsGranularity granularity PK
    timestamptz bucket_start PK
    timestamptz updated_at
  }

  AnalyticsWorkMetric {
    AnalyticsGranularity granularity PK
    timestamptz bucket_start PK
    int work_id PK
    int chapter_id PK
    bigint detail_views
    bigint chapter_views
    bigint chapter_completions
    bigint reading_attempts
    bigint completed_attempts
    bigint share_clicks
    bigint quote_clicks
    timestamptz updated_at
  }

  AnalyticsStayMetric {
    AnalyticsGranularity granularity PK
    timestamptz bucket_start PK
    uuid visit_id PK
    bigint duration_ms
    timestamptz updated_at
  }

  AnalyticsKeywordMetric {
    AnalyticsGranularity granularity PK
    timestamptz bucket_start PK
    string norm_keyword PK
    string display_keyword
    bigint search_count
    timestamptz updated_at
  }

  WorkHourlyMetric {
    timestamptz stat_hour PK
    int work_id PK
    bigint detail_views
    bigint chapter_views
    bigint chapter_completions
    timestamptz updated_at
  }
```

### 各预聚合表设计要点

| 数据表                   | 主键与二级索引                                                                                                                                    | 核心设计决策                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AnalyticsRollupBucket`  | `PK(granularity, bucket_start)`                                                                                                                   | **空桶显式确权**：即使凌晨某小时全站零事件，物化后仍写入该桶记录，使查询规划器无需为历史零流量时段回查 `AnalyticsEvent`。                                                                                                                                                                                                                                                         |
| `AnalyticsWorkMetric`    | `PK(granularity, bucket_start, work_id, chapter_id)`<br>`IDX(granularity, work_id, bucket_start)`<br>`IDX(granularity, chapter_id, bucket_start)` | **作品与章节同表建模**：`chapter_id = 0` 哨兵代表无章节归属的作品级事件（详情访问、作品页分享），`chapter_id > 0` 代表章节级事件（自增主键恒 `>= 1`），规避复合主键 `NULL` 语义问题并同时支撑全站、单作与单章三类聚合。<br>**延迟关联作品元数据**：不设 `Work` 外键、不在物化期过滤软删或篇幅类型，查询期再关联 `Work` 表，确保作品后续改分类、改篇幅或软删除后历史报表即时生效。 |
| `AnalyticsStayMetric`    | `PK(granularity, bucket_start, visit_id)`                                                                                                         | 将单次访问在窗口内的数十条 30s JSONB 心跳折叠为单行定长 `(UUID, BIGINT)`，同时保留跨小时、跨自然日同 `visit_id` 访问的精确去重分母。                                                                                                                                                                                                                                              |
| `AnalyticsKeywordMetric` | `PK(granularity, bucket_start, norm_keyword)`                                                                                                     | 以 `LOWER(TRIM(kw))` 为归一化分组键，同时维护字典序最小展示词 `MIN(TRIM(kw))` 与搜索次数 `SUM(search_count)`。                                                                                                                                                                                                                                                                    |
| `WorkHourlyMetric`       | `PK(stat_hour, work_id)`                                                                                                                          | 由 `AnalyticsWorkMetric` 的 `Hour` 层在同事务内汇总派生（仅保留阅读三项计数 `> 0` 的活跃作品行），服务公开端 24h 热榜并保障 `migrate -> api` 滚动升级期新旧实例完全兼容。                                                                                                                                                                                                         |

## 四、关键统计口径与数学不变量

多粒度预聚合要做到与全量原始事件扫描**逐比特等价**，核心在于确保每个度量在时间轴与实体轴上的可结合性（Associativity）：

### 1. 时区整数小时对齐不变量

站点业务时区固定为 `SITE_TIME_ZONE = 'Asia/Shanghai'`（恒定 `UTC+08:00`，无夏令时跳变）：

- **Hour 桶**：按 UTC 整点对齐 `[HH:00:00Z, +1h)`。
- **Day 桶**：按北京时间自然日零点对齐 `[YYYY-MM-DD 00:00:00+08, +24h)`（即前一 UTC 日 `16:00:00Z`），**严格等于 24 个连续 `Hour` 桶的并集**。
- **Week 桶**：按北京时间 ISO 自然周周一零点对齐 `[Monday 00:00:00+08, +7d)`，**严格等于 7 个连续 `Day` 桶的并集**。

因此，`Day` 层无需再扫描 `AnalyticsEvent`，直接由 24 个 `Hour` 桶 `SUM` / `MIN` 上卷；`Week` 层直接由 7 个 `Day` 桶上卷。

### 2. 完读率（`completionRate`）跨桶可加性与延迟完读修补

完读率定义为 `completedAttempts / attempts`（`attempts = 0` 时为 `null`）：

- **唯一归属起点**：每次阅读尝试 `(reading_attempt_id, reading_session_id, work_id, chapter_id)` 按其**全局首次 `chapter_view` 时间戳**落入唯一一个 `Hour` 桶（通过 `NOT EXISTS` 排除在当前切片起点前已出现过的重复重试上报）。
- **完读归因不依赖窗口右边界**：只要该阅读尝试在此后任意时刻收到匹配的 `chapter_complete`（`c.received_at >= s.received_at`，经 `reading_attempt_id` 二级索引局部 `EXISTS` 点查），即记入该起点桶的 `completed_attempts`。
- **可加性结论**：每个阅读尝试在全时间轴仅归属唯一整点小时桶，故 `reading_attempts` 与 `completed_attempts` 在 `Hour → Day → Week` 及 `章节 → 作品 → 全站` 任意组合汇总时均可直接求和，最终再由 `SUM(completed_attempts) / SUM(reading_attempts)` 派生 `completionRate`。

当读者在跨小时、跨午夜甚至跨周边界（如周日 `23:50` 进入章节、周一 `00:25` 读完，此时周日的 `Hour`、`Day` 与上周 `Week` 桶均已生成）完成阅读时，`refreshHourlyMetrics` 会在单事务内执行**延迟完读级联修补**：

```mermaid
sequenceDiagram
  participant Cron as WorkMetricsScheduler (01:05)
  participant Svc as AnalyticsMetricsService
  participant DB as PostgreSQL (单事务)

  Cron->>Svc: refreshHourlyMetrics(Monday 01:05+08)
  Svc->>DB: 1. findLateCompletedHoursInTx([00:00+08, 01:00+08))
  Note over DB: 发现 00:25 的 chapter_complete 对应首次 chapter_view 在周日 23:50+08
  DB-->>Svc: touchedHours = [Sunday 23:00+08]
  Svc->>DB: 2. materializeHoursInTx([Sunday 23:00+08, Monday 00:00+08])
  Svc->>DB: 3. 检测 Sunday Day 桶已存在 -> 重算 Sunday Day (24 个 Hour 桶汇总)
  Svc->>DB: 4. 检测上周 Week 桶已存在 -> 重算上周 Week (7 个 Day 桶汇总)
  DB-->>Svc: 提交事务，Hour / Day / Week 三层完读计数同步更新
```

### 3. 站点停留均值与热搜词结合律

- **站点停留均值（`averageStayMs`）**：
  - 单次页面访问内每 30s 产生的多条心跳在 `Hour → Day → Week` 上卷时按 `visit_id` 求和折叠。
  - 查询期在 PostgreSQL 内分两路聚合：**按日趋势均值**对 `Day` 桶 + 当日 `Hour` 桶 + 实时尾部按 `(date, visit_id)` 汇总后求每日 `AVG`；**区间总览均值**对 `Week` 桶 + 边缘 `Day` 桶 + 当日 `Hour` 桶 + 实时尾部按 `visit_id` 跨日归并总时长后再求 `AVG`，跨午夜长会话不会被拆成两次短访问。
- **热搜词（`hotKeywords`）**：归一化键 `norm_keyword = LOWER(kw)` 固定不变，展示词取 `MIN(display_keyword)`，次数取 `SUM(search_count)`；因 $\min(\min(A), \min(B)) = \min(A \cup B)$，跨任意层桶合并后的展示词与词频排序（`ORDER BY count DESC, norm_keyword ASC LIMIT 10`）与原始全表聚合完全一致。

## 五、分层增量聚合流水线与自愈机制

定时任务统一注册在 `WorkMetricsScheduler`（`apps/api/src/jobs/work-metrics/work-metrics.scheduler.ts`），委托 `JobRunnerService` 与 `@nestjs/locks` Redis 分布式锁互斥执行，全部支持 `POST /admin/jobs/{name}/trigger` 传入确定性 `{ runAt }` 手动回放：

| 任务名称              | Cron 周期（`Asia/Shanghai`）     | 入口方法                      | 确定性聚合窗口与自愈行为                                                                                                                                          |
| --------------------- | -------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `work-metrics.hourly` | `0 5 * * * *`（每小时 `:05`）    | `refreshHourlyMetrics(runAt)` | 物化 `floorToUtcHour(runAt) - 1h` 整点小时；反查并级联重算该小时内延迟完读命中的历史 `Hour` / `Day` / `Week` 桶。                                                 |
| `work-metrics.daily`  | `0 10 0 * * *`（每日 `00:10`）   | `refreshDailyMetrics(runAt)`  | 汇总 `runAt` 前一北京时间自然日；若当日 24 个 `Hour` 桶存在停机漏跑缺口，先以单次集合 SQL 补齐缺失 `Hour` 桶再上卷 `Day` 桶，并在所属 `Week` 桶已存在时联动刷新。 |
| `work-metrics.weekly` | `0 15 0 * * 1`（每周一 `00:15`） | `refreshWeeklyMetrics(runAt)` | 汇总 `runAt` 前一北京时间自然周（周一 `00:00` 起 7 天）；若 7 个 `Day` 桶（及其底层 `Hour` 桶）存在缺失，先集合化补齐再上卷 `Week` 桶。                           |

- **集合化零循环 SQL**：多小时补齐（`mergeHoursToSlices` 合并连续缺口时间片）与多周期上卷（`unnest(periodStarts)` 关联聚合）均在单条 SQL 语句内完成批处理，无循环串行 `await`。
- **存量迁移即刻生效**：迁移 `20261215103000_add_analytics_rollup_tables` 在建表时对当前 UTC 整点之前的历史事件一次性回填全部已完成 `Hour`、`Day`、`Week` 桶，新版本上线首请求即可命中预聚合。

## 六、贪心多粒度 + 实时尾部混合查询引擎

查询规划逻辑作为无状态纯函数收敛在 `apps/api/src/modules/analytics/analytics-rollup.helper.ts`，由 `AnalyticsRepository` 统一编排。

### 1. 时间窗口贪心切分流程

对于任意左闭右开目标区间 `[rangeStart, rangeEnd)`，规划器根据查询是否需要保留「按日序列点」选择最大粒度上限 `maxGranularity`：

- **需要按日趋势序列**（`overview.trend`、`workDetail.trend` 及每日停留均值）：`maxGranularity = 'Day'`（仅使用 `Day` → `Hour` → 原始尾部，确保每周 7 天不会被折叠成单个周点）。
- **区间总计或全量累计**（`works` 排行、`workChapters` 排行、`hotKeywords`、`overview.averageStayMs`、作品库/章节全量累计阅读数）：`maxGranularity = 'Week'`（优先整周跳跃 `Week` → 边缘散日 `Day` → 当日已完成整点 `Hour` → 原始尾部）。

```mermaid
flowchart LR
  S["输入区间 [start, end) 与有效覆盖桶"] --> W{"允许 Week 且整周已物化?"}
  W -->|"是"| AW["选入 Week 桶, 游标 +7d"] --> N["继续直至 cursor == end"]
  W -->|"否"| D{"整日已物化?"}
  D -->|"是"| AD["选入 Day 桶, 游标 +1d"] --> N
  D -->|"否"| H{"整点小时已物化?"}
  H -->|"是"| AH["选入 Hour 桶, 游标 +1h"] --> N
  H -->|"否"| AR["并入相邻连续 rawSlices, 游标 +1h"] --> N
```

以一次跨 36 天的作品排行查询（如 `2026-11-11` 至 `2026-12-15 18:28`）为例：

- 历史完整周命中 **4 个 `Week` 桶**，首尾不足一周的完整日命中 **6 个 `Day` 桶**，今日已过去整点命中 **18 个 `Hour` 桶**；
- `rawSlices` 仅剩 **`[12-15 18:00, 12-16 00:00)`** 单一区间（实际仅含最近 28 分钟的新增明细），PostgreSQL 自动裁剪掉其余 14 张月度分区。
- 若在未跑任何定时任务的单测或极端停机场景下，`rawSlices` 自动合并退化为单一 `[start, end)` 区间，保证零静默丢数。

### 2. 分桶元数据裁剪与同构合并

- **元数据防膨胀（`loadCoveredBuckets`）**：读取 `AnalyticsRollupBucket` 时，在 SQL 层自动过滤掉「已被区间内完整 `Day` 桶覆盖的 `Hour` 桶」（全量累计查询中进一步过滤掉「已被 `Week` 桶覆盖的 `Day` 桶」）。即使系统连续运行多年，单次查询加载的分桶元数据也稳定在百行量级。
- **预聚合与原始尾部同构合并**：预聚合分支通过 `unnest(granularityList, bucketStarts)` 精准驱动索引扫描，原始尾部分支调用与小时物化完全一致的 `buildRaw*RowsSql`，两路输出相同列结构后经 `UNION ALL` 一次性完成汇总排序与分页。

### 3. 查询端点与粒度映射矩阵

| 消费入口 / 接口                              | 服务方法                                   | 最大预聚合粒度                                                                | 实时尾部扫描范围                                         |
| -------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------------------------- | -------------------------------------------------------- |
| `GET /admin/analytics/overview`              | `AnalyticsQueryService.getOverview`        | 趋势与日停留：`Day`<br>区间总停留与热搜词：`Week`                             | 仅未物化的当前整点小时（共享单次 `loadCoveredBuckets`）  |
| `GET /admin/analytics/pulse`                 | `AnalyticsQueryService.getPulse`           | 直接查 `Chapter` 主表                                                         | 不涉及 `AnalyticsEvent`                                  |
| `GET /admin/analytics/works`                 | `AnalyticsQueryService.getWorks`           | `Week`                                                                        | 仅未物化的当前整点小时                                   |
| `GET /admin/analytics/works/{id}`            | `AnalyticsQueryService.getWorkDetail`      | `Day`（命中 `(granularity, work_id, bucket_start)` 索引）                     | 仅当前整点小时 + 该作品索引过滤                          |
| `GET /admin/analytics/works/{id}/chapters`   | `AnalyticsQueryService.getWorkChapters`    | `Week`（命中 `(granularity, work_id, bucket_start)` 索引且 `chapter_id > 0`） | 仅当前整点小时 + 该作品索引过滤                          |
| `GET /admin/works` / `GET /admin/works/{id}` | `workVisitCounts` / `rankWorkIdsByMetrics` | `Week`（全历史 `planAllTimeRollup`）                                          | 仅首尾未物化开放边界（触发 `AnalyticsEvent` 月分区裁剪） |
| `GET /admin/works/{workId}/chapters`         | `chapterVisitCounts`                       | `Week`（命中 `(granularity, chapter_id, bucket_start)` 索引）                 | 仅首尾未物化开放边界（触发月分区裁剪）                   |
| `GET /public/works/popular`                  | `WorksRepository.listPopularForPublic`     | `WorkHourlyMetric`（过去 24 整点小时）                                        | 不扫原始表                                               |

## 七、代码分层职责与验证清单

### 1. 目录与职责边界

严格遵循 [api.md](../agents/api.md) 四层单向依赖流（`jobs → modules → infra`）与表写归属矩阵（`AnalyticsEvent`、`AnalyticsRollupBucket`、`AnalyticsWorkMetric`、`AnalyticsStayMetric`、`AnalyticsKeywordMetric`、`WorkHourlyMetric` 均由 `modules/analytics` 独占写入）：

```text
apps/api/src/
├── jobs/work-metrics/
│   ├── work-metrics.module.ts              # 导入 AnalyticsModule
│   └── work-metrics.scheduler.ts           # 薄壳声明 hourly / daily / weekly @Cron 与注册表规格
└── modules/analytics/
    ├── analytics.module.ts                 # 仅导出 AnalyticsQueryService 与 AnalyticsMetricsService
    ├── public-analytics.controller.ts      # POST /public/analytics/events oRPC 入口
    ├── admin-analytics.controller.ts       # /admin/analytics/* 5 个管理端 oRPC 入口
    ├── analytics-ingest.service.ts         # 埋点 event_id 幂等校验、目标实体核验与明细落库
    ├── analytics-metrics.service.ts        # 小时物化、日/周集合化上卷、缺桶自愈与延迟完读级联修补
    ├── analytics-query.service.ts          # 管理端分析编排与跨模块作品/章节累计访问计数门面
    ├── analytics.repository.ts             # 分桶元数据裁剪加载与多粒度 + 实时尾部原生 SQL 查询
    ├── analytics-rollup.helper.ts          # 纯函数：时间桶边界、贪心窗口规划与同构原始切片 SQL 构造
    └── analytics.mapper.ts                 # 纯转换：补齐空日期趋势点、完读率派生与封面 URL 映射
```

### 2. 改动必跑验证

- **存量迁移回放与分区裁剪测试**：
  `pnpm exec vitest run packages/db/tests/analyticsRollupMigration.spec.ts packages/db/tests/analyticsPartitions.spec.ts apps/api/tests/integration/analytics-partitions.spec.ts`
- **定时聚合幂等、级联修补与混合查询等价性单测**（含删除已归档原始事件后对比全量原始基线）：
  `pnpm exec vitest run apps/api/tests/unit/jobs/work-metrics.spec.ts apps/api/tests/unit/modules/analytics.spec.ts`
- **管理端任务列表与手动触发契约 E2E**：
  `pnpm exec vitest run apps/api/tests/e2e/api-full-contract.spec.ts`
- **全量静态与架构门禁**：
  `pnpm check`
