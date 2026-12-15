# 阅读统计与多粒度聚合架构设计

本文档定义 Moelian 匿名阅读统计子系统的端到端架构：主站离散埋点采集、跨端契约、明细月度分区落盘、`Hour` / `Day` / `Week` 三层全量保留与阶梯式连续水位上卷、跨边界延迟完读级联修补，以及纯预聚合分层切分查询引擎。

关联专题：

- [analytics-partitioning.md](./analytics-partitioning.md) — `AnalyticsEvent` 月度 `RANGE` 分区结构、续建规范与 Prisma 漂移红线
- [scheduled-jobs.md](./scheduled-jobs.md) — 定时任务顶层执行器（`JobRunnerService`）、Redis 分布式锁与手动触发契约

## 一、模块定位与端到端拓扑

阅读统计模块在不追踪个人身份、不启用轮询心跳的前提下，支撑三类核心业务能力：

1. **公开端实时热榜**：`GET /public/works/popular` 基于 `WorkHourlyMetric` 过去 24 个已完成整点小时的阅读与完读热度排序。
2. **管理端数据分析看板**：提供全站总览与按日趋势（`GET /admin/analytics/overview`）、实时待发脉冲（`GET /admin/analytics/pulse`）、作品阅读排行（`GET /admin/analytics/works`）、单作品趋势（`GET /admin/analytics/works/{id}`）及章节统计明细（`GET /admin/analytics/works/{id}/chapters`），支持最长 366 天自然日区间查询。
3. **后台作品库与章节累计计数**：为后台作品列表/详情（`viewCount`、`chapterViewCount` 及按阅读量排序分页）与章节管理列表提供全历史预聚合累计阅读计数。

管理端数据分析与累计计数采用 **T+1 小时最终一致性**设计：查询期 **100% 读取预聚合指标表**，完全不回扫 `AnalyticsEvent` 原始分区表，不维护独立分桶账本表或跨存储水位。

```mermaid
flowchart TB
  subgraph Main["apps/main (公开阅读主站)"]
    UA["useAnalytics.ts (详情 / 章节尝试 / 搜索 / 分享)"]
  end

  subgraph ApiIngest["apps/api 写入链路"]
    PAC["PublicAnalyticsController (POST /public/analytics/events)"]
    AIS["AnalyticsIngestService (event_id 幂等 + 已发布实体校验)"]
  end

  subgraph Storage["@moelian/db (PostgreSQL 17)"]
    AE["AnalyticsEvent (北京时间自然月 RANGE 分区明细真源)"]
    AWM["AnalyticsWorkMetric (Hour / Day / Week 全保留 7 项指标预聚合)"]
    AKM["AnalyticsKeywordMetric (Hour / Day / Week 全保留热搜词预聚合)"]
    WHM["WorkHourlyMetric (公开端 24h 热榜小时投影)"]
  end

  subgraph Jobs["apps/api 定时聚合链路"]
    WMS["WorkMetricsScheduler (hourly :05 / daily 00:10 / weekly 周一 00:15)"]
    AMS["AnalyticsMetricsService (连续水位推进 + Hour->Day->Week 阶梯上卷 + 延迟完读修补)"]
  end

  subgraph Query["apps/api 纯预聚合查询链路"]
    AQS["AnalyticsQueryService + AnalyticsMapper"]
    AR["AnalyticsRepository"]
    AAC["AdminAnalyticsController (/admin/analytics/*)"]
    WS["WorksService / ChaptersService (后台累计阅读计数与公开端热榜)"]
  end

  UA -->|"异步 POST"| PAC --> AIS --> AE
  WMS -->|"JobRunnerService + Redis 锁"| AMS
  AE -->|"仅小时物化按水位读取"| AMS
  AMS -->|"阶梯上卷与级联修补"| AWM & AKM & WHM
  AAC --> AQS --> AR
  WS --> AQS
  WHM -->|"过去 24 整点小时"| WS
  AWM & AKM -->|"按水位分界点零重叠索引读取"| AR
```

## 二、埋点事件模型与采集契约

契约单一真源位于 `packages/contracts/src/public/analytics.ts`（`POST /public/analytics/events`，请求体上限 `64 KiB`，响应 `204 No Content`）。所有事件均按离散用户动作触发，携带客户端生成的 `eventId`（UUIDv7），服务端按 `event_id` 索引幂等去重。

### 1. 事件分类与落盘映射

| 类别         | `event_type` 落盘值               | `work_id` / `chapter_id`    | 关联标识与扩展载荷                                          | 采集触发时机（`apps/main/app/composables/useAnalytics.ts`）                                  |
| ------------ | --------------------------------- | --------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 作品详情访问 | `work_detail_view`                | 必填 / `NULL`               | 禁止携带阅读尝试与会话 ID；`properties` 仅允许数值或布尔    | 作品详情加载成功且匹配当前路由时记录一次                                                     |
| 章节进入     | `chapter_view`                    | 服务端由章节反查作品 / 必填 | 成对携带 `readingAttemptId` 与 `readingSessionId`           | 章节加载成功时生成新 `readingAttemptId`，同标签页连续切章复用 30 分钟滑动 `readingSessionId` |
| 章节读完     | `chapter_complete`                | 服务端由章节反查作品 / 必填 | 必填同一阅读过程的 `readingAttemptId` 与 `readingSessionId` | 阅读进度首次触底时上报，单次挂载最多触发一次                                                 |
| 作品分享点击 | `moelian.work_share_click`        | 可选 / 可选                 | 正式 ID 落列，同时兼容历史 `properties.workId`              | 点击作品或章节分享按钮                                                                       |
| 小说选段分享 | `moelian.novel_quote_share_click` | 可选 / 可选                 | 正式 ID 落列，同时兼容历史 `properties.chapterId`           | 生成或复制小说选段分享卡片（不采集正文内容）                                                 |
| 站内搜索提交 | `moelian.search_submit`           | `NULL` / `NULL`             | `properties: { keyword: trim 1..100 }`                      | 用户主动提交非空搜索词                                                                       |

### 2. 写入边界与隐私保护

- **已发布实体守卫**：`AnalyticsIngestService` 对 `detail`、`chapter`、`chapter_complete` 事件实时校验目标作品及章节处于 `Published` 且未软删除状态，不存在或未发布返回 `404 NOT_FOUND`，防止草稿预览污染线上阅读指标。
- **最小化采集**：通用自定义扩展字段 `AnalyticsEventPropertiesSchema` 最多允许 16 个键值且仅接受 `number | boolean`，从协议层阻断自由文本隐私落库。

## 三、存储模型与多粒度预聚合表设计

系统在保留 `AnalyticsEvent` 月度分区明细真源的基础上，仅用两张多粒度业务预聚合表（`AnalyticsWorkMetric`、`AnalyticsKeywordMetric`）与原有的 24h 热榜表（`WorkHourlyMetric`）支撑全站全部统计查询：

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
| `AnalyticsWorkMetric`    | `PK(granularity, bucket_start, work_id, chapter_id)`<br>`IDX(granularity, work_id, bucket_start)`<br>`IDX(granularity, chapter_id, bucket_start)` | **作品与章节同表建模**：`chapter_id = 0` 哨兵代表无章节归属的作品级事件（详情访问、作品页分享），`chapter_id > 0` 代表章节级事件（自增主键恒 `>= 1`），规避复合主键 `NULL` 语义问题并同时支撑全站、单作与单章三类聚合。<br>**延迟关联作品元数据**：不设 `Work` 外键、不在物化期过滤软删或篇幅类型，查询期再关联 `Work` 表，确保作品后续改分类、改篇幅或软删除后历史报表即时生效。 |
| `AnalyticsKeywordMetric` | `PK(granularity, bucket_start, norm_keyword)`                                                                                                     | 以 `LOWER(TRIM(kw))` 为归一化分组键，同时维护字典序最小展示词 `MIN(TRIM(kw))` 与搜索次数 `SUM(search_count)`。                                                                                                                                                                                                                                                                    |
| `WorkHourlyMetric`       | `PK(stat_hour, work_id)`                                                                                                                          | 由 `materializeHoursRangeInTx` 在同事务内直接从 `Hour` 粒度汇总派生（仅保留阅读三项计数 `> 0` 的活跃作品行），服务公开端 24h 热榜并保障滚动升级期新旧实例完全兼容。                                                                                                                                                                                                               |

## 四、关键统计口径与三层金字塔不变量

### 1. 时区对齐与三层全量保留金字塔（`Hour -> Day -> Week`）

站点业务时区固定为 `SITE_TIME_ZONE = 'Asia/Shanghai'`（恒定 `UTC+08:00`，无夏令时跳变），每个北京时间自然日精确包含 24 个 UTC 整点小时：

- **Hour 层（最细粒度基座，全量保留）**：按 UTC 整点对齐 `[HH:00:00Z, +1h)`，唯一直接从 `AnalyticsEvent` 物化提取的层级，所有历史整点小时永久保留，既支撑当日未满自然日的趋势与计数，也为后续按小时细粒度下钻预留完整数据。
- **Day 层（长期趋势层，全量保留）**：按北京时间自然日零点对齐 `[YYYY-MM-DD 00:00:00+08, +24h)`，直接由已物化的 `Hour` 层 `SUM` / `MIN` 上卷生成，不回扫 `AnalyticsEvent`。
- **Week 层（长区间与全历史主干层，全量保留）**：按北京时间 ISO 自然周周一零点对齐 `[Monday 00:00:00+08, +7d)`，直接由已物化的 `Day` 层 `SUM` / `MIN` 上卷生成。
- **分层一致性不变量**：任意时刻令 $D_{\text{end}}$ 为已归档自然日右边界、$W_{\text{end}}$ 为已归档自然周右边界（恒有 $W_{\text{end}} \le D_{\text{end}}$），在任意 `< D_end` 的自然日上恒有 $\text{Day}[d] = \sum_{h \in d} \text{Hour}[h]$，在任意 `< W_end` 的自然周上恒有 $\text{Week}[w] = \sum_{d \in w} \text{Day}[d]$。

### 2. 完读率（`completionRate`）跨桶可加性与延迟完读修补

完读率定义为 `completedAttempts / attempts`（`attempts = 0` 时为 `null`）：

- **唯一归属起点**：每次阅读尝试 `(reading_attempt_id, reading_session_id, work_id, chapter_id)` 按其**全局首次 `chapter_view` 时间戳**落入唯一 UTC 整点小时桶（通过 `NOT EXISTS` 排除在当前聚合区间起点前已出现过的重复进入上报，区间内部由 `DISTINCT ON` 取最早一条）。
- **完读归因不依赖窗口右边界**：只要该阅读尝试在此后任意时刻收到匹配的 `chapter_complete`（`c.received_at >= s.received_at`），即记入该起点小时桶的 `completed_attempts`。
- **可加性结论**：每个阅读尝试在全时间轴仅归属唯一整点小时，故 `reading_attempts` 与 `completed_attempts` 由 `Hour` 上卷至 `Day`、`Week` 以及跨章节汇总时均可直接求和，最终由 `SUM(completed_attempts) / SUM(reading_attempts)` 派生 `completionRate`。

当读者跨小时、跨午夜甚至跨周边界读完章节（如周日 `23:50` 进入章节、周一 `00:25` 读完，此时周日已上卷为 `Day` 且上周已上卷为 `Week`）时，`refreshHourlyMetrics` 会在单事务内执行**三层级联修补**：

```mermaid
sequenceDiagram
  participant Cron as WorkMetricsScheduler (01:05)
  participant Svc as AnalyticsMetricsService
  participant DB as PostgreSQL (单事务)

  Cron->>Svc: refreshHourlyMetrics(Monday 01:05+08)
  Svc->>DB: 1. 物化最新整点 [00:00+08, 01:00+08) 至 Hour
  Svc->>DB: 2. findLateCompletedHoursInTx([00:00+08, 01:00+08))
  Note over DB: 发现 00:25 的 chapter_complete 对应首次 chapter_view 在周日 23:50+08
  DB-->>Svc: touchedHours = [Sunday 23:00+08]
  Svc->>DB: 3. 精准重算周日 [23:00+08, 24:00+08) 更新 Hour 与 WorkHourlyMetric
  Svc->>DB: 4. 检测周日 < compactedDayEnd -> 由 Hour 重新上卷刷新周日 Day
  Svc->>DB: 5. 检测周日 < compactedWeekEnd -> 由 Day 重新上卷刷新上周 Week
  DB-->>Svc: 提交事务，Hour / Day / Week 完读计数同步生效
```

### 3. 热搜词（`hotKeywords`）结合律

归一化键 `norm_keyword = LOWER(kw)` 固定不变，展示词取 `MIN(display_keyword)`，次数取 `SUM(search_count)`；因 $\min(\min(A), \min(B)) = \min(A \cup B)$，跨 `Week`、`Day`、`Hour` 任意合并后的展示词与词频排序（`ORDER BY count DESC, norm_keyword ASC LIMIT 10`）与原始全表聚合一致。

## 五、连续水位推进与阶梯式自愈上卷流水线

定时任务统一注册在 `WorkMetricsScheduler`（`apps/api/src/jobs/work-metrics/work-metrics.scheduler.ts`），委托 `JobRunnerService` 与 `@nestjs/locks` Redis 分布式锁互斥执行，全部支持 `POST /admin/jobs/{name}/trigger` 传入确定性 `{ runAt }` 手动回放。

系统直接利用指标表主键前缀索引读取各粒度的 `MAX(bucket_start)` 作为连续水位（无需独立分桶元数据表或 Redis 水位）：

| 任务名称              | Cron 周期（`Asia/Shanghai`）     | 入口方法                      | 连续水位推进与阶梯上卷行为                                                                                                                                        |
| --------------------- | -------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `work-metrics.hourly` | `0 5 * * * *`（每小时 `:05`）    | `refreshHourlyMetrics(runAt)` | 从 `lastHourEnd` 连续追平至 `floorToUtcHour(runAt)` 物化 `Hour` 与 `WorkHourlyMetric`，若存在跨时段延迟完读则重算对应历史 `Hour` 并级联上卷 `Day`/`Week`。        |
| `work-metrics.daily`  | `0 10 0 * * *`（每日 `00:10`）   | `refreshDailyMetrics(runAt)`  | 若 `lastHourEnd < todayStart` 先追平 `Hour`，再从 `compactedDayEnd` 连续将已完成自然日的 `Hour` 行集合化上卷写入 `Day`（保留全部 `Hour` 行），必要时级联 `Week`。 |
| `work-metrics.weekly` | `0 15 0 * * 1`（每周一 `00:15`） | `refreshWeeklyMetrics(runAt)` | 按需先补齐 `< currentWeekStart` 的 `Hour` 与 `Day`，再从 `compactedWeekEnd` 连续将已完成自然周的 `Day` 行集合化上卷写入 `Week`。                                  |

- **集合化零循环 SQL**：无论是追平多个连续小时、上卷多个自然日还是多个自然周，全部通过单一 `[rangeStart, rangeEnd)` 区间查询一次性集合化写入，无逐桶循环 `await`。
- **存量迁移与开发种子同构**：迁移 `20261215103000_add_analytics_rollup_tables` 与 `scripts/seed/database.mts` 均先将已完成整点物化至 `Hour`，再逐层由 `Hour` 上卷 `Day`、由 `Day` 上卷 `Week`。

## 六、纯预聚合分层切分查询引擎

虽然 `Hour`、`Day`、`Week` 三层数据全量保留，查询层在 `AnalyticsRepository`（`apps/api/src/modules/analytics/analytics.repository.ts`）通过主键 B-Tree 端点探针（`MAX(bucket_start)`）动态计算各层右水位分界点，使各粒度分支在时间轴上**严格零重叠**，且 **`Hour` 分支仅扫描尚未归档进 `Day` 的当日近期小时行（0 至 23 小时）**，历史小时行完全不参与扫描：

### 1. 按日趋势查询（`Day` + 未归档 `Hour` 二分）

通过 `day_cutoff` CTE（`d_end = GREATEST(MAX(Week) + 7d, MAX(Day) + 1d)`）将 `[start, end)` 二分：

- **已归档自然日分支**：`granularity = 'Day' AND bucket_start >= $start AND bucket_start < $end`。
- **未归档当日边缘分支**：`granularity = 'Hour' AND bucket_start >= GREATEST($start, COALESCE(d_end, $start)) AND bucket_start < $end`（B-Tree 直接定位至 `d_end` 之后，查询纯历史区间时该范围为空、零扫描）。

### 2. 区间总计与全历史累计（`Week` 主干 + 未成周 `Day` + 未成日 `Hour` 三分）

区间总计（作品排行、章节排行、热搜词）与全历史累计（后台作品列表/详情访问量、按阅读量排序分页、章节列表阅读量）按 `Week -> Day -> Hour` 阶梯切分：

```mermaid
flowchart LR
  Q["查询区间 [start, end) 或全历史"] --> P["主键端点探针求完整周跨度 [w_start, w_end) 与日归档边界 d_end"]
  P --> B1["主干分支: Week 覆盖已归档完整周"]
  P --> B2["中层边缘: Day 覆盖未满整周的已归档自然日"]
  P --> B3["尾部边缘: Hour 仅扫描 >= d_end 的当日未成日整点"]
  B1 & B2 & B3 --> U["UNION ALL 汇总排序与分页 (零重叠 / 零原始表扫描)"]
```

### 3. 查询端点与索引映射矩阵

| 消费入口 / 接口                              | 服务方法                                   | 读取粒度与使用索引                                                                            |
| -------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `GET /admin/analytics/overview`              | `AnalyticsQueryService.getOverview`        | 按日趋势：`Day` + `>= d_end` 的 `Hour`<br>热搜词：`Week` + 未成周 `Day` + `>= d_end` `Hour`   |
| `GET /admin/analytics/pulse`                 | `AnalyticsQueryService.getPulse`           | 直接查 `Chapter` 主表                                                                         |
| `GET /admin/analytics/works`                 | `AnalyticsQueryService.getWorks`           | `Week` + 未成周 `Day` + `>= d_end` `Hour`（主键 `(granularity, bucket_start)` 范围扫描）      |
| `GET /admin/analytics/works/{id}`            | `AnalyticsQueryService.getWorkDetail`      | `Day` + `>= d_end` `Hour`（命中 `(granularity, work_id, bucket_start)` 二级索引）             |
| `GET /admin/analytics/works/{id}/chapters`   | `AnalyticsQueryService.getWorkChapters`    | `Week` + 未成周 `Day` + `>= d_end` `Hour`（命中 `(granularity, work_id, bucket_start)`）      |
| `GET /admin/works` / `GET /admin/works/{id}` | `workVisitCounts` / `rankWorkIdsByMetrics` | 全历史 `Week` + `>= w_end` `Day` + `>= d_end` `Hour`（命中 `(granularity, work_id, ...)`）    |
| `GET /admin/works/{workId}/chapters`         | `chapterVisitCounts`                       | 全历史 `Week` + `>= w_end` `Day` + `>= d_end` `Hour`（命中 `(granularity, chapter_id, ...)`） |
| `GET /public/works/popular`                  | `WorksRepository.listPopularForPublic`     | `WorkHourlyMetric`（过去 24 整点小时）                                                        |

## 七、代码分层职责与验证清单

### 1. 目录与职责边界

严格遵循 [api.md](../agents/api.md) 四层单向依赖流（`jobs → modules → infra`）与表写归属矩阵（`AnalyticsEvent`、`AnalyticsWorkMetric`、`AnalyticsKeywordMetric`、`WorkHourlyMetric` 均由 `modules/analytics` 独占写入）：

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
    ├── analytics-metrics.service.ts        # 连续水位推进、Hour -> Day -> Week 阶梯上卷与延迟完读修补
    ├── analytics-query.service.ts          # 管理端分析编排与跨模块作品/章节累计访问计数门面
    ├── analytics.repository.ts             # 纯预聚合原生 SQL 查询（按水位分界点零重叠切分）
    ├── analytics-rollup.helper.ts          # 纯函数：时间桶边界计算与原始事件小时聚合 SQL 构造
    └── analytics.mapper.ts                 # 纯转换：补齐空日期趋势点、完读率派生与封面 URL 映射
```

### 2. 改动必跑验证

- **存量迁移回放与分区裁剪测试**：
  `pnpm exec vitest run packages/db/tests/analyticsRollupMigration.spec.ts packages/db/tests/analyticsPartitions.spec.ts apps/api/tests/integration/analytics-partitions.spec.ts`
- **连续水位推进、三层全量保留上卷、延迟完读级联修补与纯预聚合等价性单测**：
  `pnpm exec vitest run apps/api/tests/unit/jobs/work-metrics.spec.ts apps/api/tests/unit/modules/analytics.spec.ts`
- **管理端任务列表与手动触发契约 E2E**：
  `pnpm exec vitest run apps/api/tests/e2e/api-full-contract.spec.ts`
- **全量静态与架构门禁**：
  `pnpm check`
