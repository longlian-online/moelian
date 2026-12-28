# 推荐系统设计与架构规范（双路召回 + 通用动态配置模块）

本文档定义 Moelian 推荐系统的整体架构、数据存储分工、双路召回与混排机制、通用动态配置模块（`modules/app-configs`）、管理后台沙盒预览及归因埋点规范，并为后续接入兴趣路与多路召回保留清晰扩展边界。

---

## 1. 整体架构与数据分工

核心思路：**最新路直查 PostgreSQL 承担全局兜底，热度路读 Redis 加速**；在线接口通过可插拔 `RecallChannel` 并行召回，在内存中完成过滤、穿插混排与状态推进。

```mermaid
flowchart LR
    subgraph Input["数据输入"]
        CFG["通用 KV 配置 (AppConfig + Redis Cache-Aside)"]
        EVT["实时行为 (不感兴趣 / 归因埋点)"]
        JOB["定时任务 (recommendation.heat_refresh)"]
    end

    subgraph Recall["可扩展多路召回 (RecallChannel[])"]
        R1["LatestRecallService (PG 双指针 + 全局兜底)"]
        R2["HotRecallService (Redis ZSET 衰减热榜)"]
        R3["未来扩展: InterestRecallService (兴趣路)"]
    end

    subgraph Merge["过滤与组装"]
        F["内存 Set 过滤 (长期排除 + 短期已推)"]
        M["平滑加权穿插混排 + 跨路去重 + 最新路兜底"]
        OUT["WorksService 批量补全 + 返回归因字段"]
    end

    CFG -.配置参数.-> JOB & Recall & Merge
    EVT --> F
    JOB --> R2
    R1 & R2 --> F --> M --> OUT
    R3 -.预留插槽.-> F
```

### PostgreSQL 与 Redis 分工

| 数据类别                                                                             | 存储位置               | 读写策略与容错                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------ | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 作品主表（含最新路查询）、小时热度汇总 `WorkHourlyMetric`、行为埋点 `AnalyticsEvent` | **PostgreSQL**         | 业务真源；最新路按 `Work.id` 索引范围直查，零双写同步成本                                                                                                                                                |
| 动态 KV 配置 `AppConfig`                                                             | **PostgreSQL + Redis** | 单表 append-only 快照（`@@unique([key, version])`）；Cache-Aside 模式（写库后 `DEL` 缓存，读未命中回填 Redis，TTL 24 小时），Redis 不可用直接回源 PG                                                     |
| 长期排除集 `RecommendationExclusion`                                                 | **PostgreSQL + Redis** | PG 持久真源（已接入不感兴趣 `Dismissed`，预留完读 `Completed` 与书架 `Bookshelf` 枚举槽位）；写后直接 `DEL` Redis 热缓存，读未命中回填 7 天热缓存（带 `__empty__` 哨兵防穿透），冷访客自动淘汰释放内存   |
| 分区热度榜（`ALL` / `MANGA` / `NOVEL`）                                              | **Redis ZSET**         | 定时任务按 `WorkHourlyMetric` 周期重算，临时 Key + `RENAME` 原子切换，TTL 48 小时；不可读时热度路返回空，由最新路 100% 兜底                                                                              |
| 最新路双指针 `head` / `tail`                                                         | **Redis Hash**         | 按 `(subject, scope)` 分区存储，滑动续期 90 天；不可读时降级为按 `id DESC` 拉取最新一批                                                                                                                  |
| 短期已推集                                                                           | **Redis ZSET**         | 按 `(subject, scope)` 存储本轮全部下发作品（含最新路与热度路），以单条独立到期时间戳为 score；仅热度路（及未来兴趣路）读取过滤，防止新作刚从最新路推出又立刻从热度路撞脸；最新路仍仅靠双指针保证兜底能力 |

---

## 2. 召回通道与可扩展抽象

所有具体召回通道实现统一收敛在模块私有子目录 `apps/api/src/modules/recommendations/channels/` 下，对外仅通过模块顶层 `RecommendationsService` 暴露编排入口，外部模块与定时任务无法直接穿透引用内部召回实现：

| 召回路                         | 实现位置                                      | 数据源     | 排序依据                          | 推进 / 防重机制                                      | 定位                                                                                         |
| ------------------------------ | --------------------------------------------- | ---------- | --------------------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| **最新路（`latest`）**         | `channels/latest-recall.service.ts`           | PostgreSQL | 作品自增 `id`                     | **双指针（`head` / `tail`）**，触底单次回卷至 `head` | 保证新作曝光 + **全局兜底**（`isFallback: true`）                                            |
| **热度路（`hot`）**            | `channels/hot-recall.service.ts`              | Redis ZSET | 窗口期加权互动分 + 指数半衰期衰减 | **短期已推集（单条独立 TTL）**                       | 提供高口碑内容，榜单动态重排不错位                                                           |
| **兴趣路（`interest`，预留）** | `channels/interest-recall.service.ts`（预留） | Redis      | 用户标签画像 × 标签热榜           | **短期已推集（单条独立 TTL）**                       | 契约枚举与混排器已预留；后续在 `channels/` 新增实现并注册至 `RECALL_CHANNELS_TOKEN` 即可接入 |

最新路与热度路只召回 `submitter_id` 为空的已发布站务作品，读者投稿不进入推荐流。

### 主体标识与分区隔离

- **统一主体抽象（`RecommendationSubject`）**：V1 使用匿名访客 UUID（`a:<visitorId>`），后续读者账号体系合入后可无缝扩展登录用户（`u:<userId>`），无需变更 Redis Key 结构或数据库表结构。
- **内容分区（`scope`）**：支持 `ALL`、`MANGA`、`NOVEL` 三套独立分区。最新路双指针、热度榜 ZSET 与短期已推集均按 `scope` 隔离，防止漫画流游标污染小说流。

---

## 3. 各路核心机制

### 3.1 最新路：基于数据库自增 `id` 的双指针窗口

复用 `Work.id` 的严格递增特性与复合索引 `Work(status, deleted_at, content_type, id DESC)`，为每个 `(subject, scope)` 维护 `head`（已看最大 `id`）与 `tail`（已翻最小 `id`）：

```mermaid
flowchart TD
    S["请求最新路候选 (直查 PG)"] --> A{"是否有游标?"}
    A -- "否 (首次访问)" --> A1["按 id DESC 预捞最新一批，初始化 head/tail"]
    A -- "是" --> B{"id > head 新增积压数?"}
    B -- "0" --> C["按 id < tail DESC 预捞更早作品"]
    B -- "> backlogResetThreshold" --> A1
    B -- "1..threshold" --> E["按 id > head ASC 紧贴 head 消费新作"]
    E --> F{"候选足够?"}
    F -- "是" --> END["返回候选"]
    F -- "否" --> C
    C --> G{"tail 是否触底?"}
    G -- "否" --> END
    G -- "是" --> H["单次回卷: 按 id <= head DESC 循环补齐"] --> END
    A1 --> END
```

关键边界约束：

- **绝不拼接长 SQL `NOT IN`**：按 `candidateMultiplier` 放大倍数做干净的索引范围扫描，捞回后在内存中用 `exclusionSet.has(workId)` 过滤；若单批过滤后不足，推进内部边界 `id` 最多补扫 3 轮（有界循环）。
- **精准游标推进**：仅按本轮**最终下发**中实际来自 `latest`（含兜底）的作品推进 `head` / `tail`，未下发的多余候选不消耗指针；`dryRun` 沙盒预览绝不写游标。
- **防死循环**：单次请求触底最多回卷一次，避免全库作品均被排除时陷入死循环。

### 3.2 热度路：基于 `WorkHourlyMetric` 的时间衰减加权榜

由定时任务 `recommendation.heat_refresh`（`apps/api/src/jobs/recommendation-heat/`，每小时第 10 分触发，紧跟 `work-metrics.hourly`，支持管理后台手动触发）按距 `runAt` 的滚动 `windowDays × 24h` 窗口与 24 小时整天桶（$d \in [0, \text{windowDays}-1]$）汇总 `WorkHourlyMetric`，消除每日零点切换瞬间的空窗断崖：

$$\text{热度分}(w) = \sum_{d=0}^{\text{windowDays}-1} \Big(\text{详情浏览}_{w,d} \cdot w_{\text{detail}} + \text{章节阅读}_{w,d} \cdot w_{\text{chapter}} + \text{章节完读}_{w,d} \cdot w_{\text{complete}} + \text{收藏}_{w,d} \cdot w_{\text{favorite}}\Big) \times 0.5^{\frac{d}{\text{halfLifeDays}}}$$

- 收藏权重位 `favorite` 已在配置模型与公式中预留（当前源数据为 0，待服务端书架/收藏接入后直接生效）。
- 计算完成后按 `maxRankSize` 截断，分别通过临时 Key + `RENAME` 原子切换写入 `rec:hot:all`、`rec:hot:manga`、`rec:hot:novel`，并记录 `rec:hot:meta` 供后台展示。

### 3.3 平滑加权穿插混排与全局兜底

混排器（`apps/api/src/modules/recommendations/recommendation-mixer.helper.ts`）负责将多路召回候选按权重均匀穿插为定长列表（天然支持双路、三路及任意 N 路配比）。

#### 核心术语说明

| 术语                                                  | 作用与直觉理解                                                                                                                                                                                                                                      |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **平滑加权轮询（Smooth Weighted Round-Robin, SWRR）** | **均匀排坑算法**：避免“前 6 条全最新、后 4 条全热门”分块扎堆。每生成一个推荐位，各激活通道先加上自身权重分，**当前最高分通道拿走坑位并扣掉总权重（100）**，循环往复即可均匀打散。                                                                   |
| **跨路去重（同路顺延）**                              | **撞车不丢坑**：同一部作品同时出现在多路候选中时，只保留首次命中的坑位；后撞车的那一路跳过该作品、**顺延取本路下一部候选**顶上，不丢失本路配比坑位。                                                                                                |
| **两级原位兜底（Fallback）**                          | **缺货由最新路补坑**：某路候选耗尽时，原坑位由兜底通道（`latest`）原位补齐并标记 `isFallback = true`。优先复用本轮已预捞在内存中的最新路余量（**一级兜底**，零查库）；仍不足时顺着上次数据库扫描边界补查一次差额（**二级兜底** `recallFallback`）。 |

#### 混排与兜底流程

```mermaid
flowchart TD
    S1["1. SWRR 排坑: 按权重分依次排出本页每个坑位归属哪一路"]
    S2["2. 原路填坑: 从目标路取第一部未入选作品 (撞车则顺延取本路下一部)"]
    CHECK{"目标路还有可用候选吗?"}
    OK["正常入坑 (isFallback = false)"]
    FB1{"一级兜底: 最新路内存预捞余量够补吗?"}
    FILL1["用最新路内存余量原位补坑 (isFallback = true，不查库)"]
    FILL2["二级兜底: 调一次 recallFallback 续扫数据库补齐 (isFallback = true)"]
    END["输出连续顺位 position；正式请求将整页记入短期已推集，并按实际最新路下发推进双指针"]

    S1 --> S2 --> CHECK
    CHECK -- "有" --> OK --> END
    CHECK -- "已耗尽" --> FB1
    FB1 -- "够" --> FILL1 --> END
    FB1 -- "不够" --> FILL2 --> END
```

#### 5 坑位实例推演（配比 `热度 60 : 最新 40`，热度池 `[#100, #101]`，最新池 `[#100, #201, #202, #203]`）

| 顺位 `position` | SWRR 攒分选路 `(热度分, 最新分)`                              | 原定通道 `intendedSource` | 取数动作                                      | 入选作品 | 实际来源 `recallSource` | 兜底 `isFallback` |
| :-------------: | ------------------------------------------------------------- | :-----------------------: | --------------------------------------------- | :------: | :---------------------: | :---------------: |
|       `1`       | `(0, 0)` 加权重 → `(60, 40)`，选热度，扣 100 → `(-40, 40)`    |           `hot`           | 取热度第 1 部 `#100`                          |  `#100`  |          `hot`          |      `false`      |
|       `2`       | `(-40, 40)` 加权重 → `(20, 80)`，选最新，扣 100 → `(20, -20)` |         `latest`          | `#100` 已在顺位 1，**顺延**取 `#201`          |  `#201`  |        `latest`         |      `false`      |
|       `3`       | `(20, -20)` 加权重 → `(80, 20)`，选热度，扣 100 → `(-20, 20)` |           `hot`           | 取热度第 2 部 `#101`                          |  `#101`  |          `hot`          |      `false`      |
|       `4`       | `(-20, 20)` 加权重 → `(40, 60)`，选最新，扣 100 → `(40, -40)` |         `latest`          | 取 `#202`                                     |  `#202`  |        `latest`         |      `false`      |
|       `5`       | `(40, -40)` 加权重 → `(100, 0)`，选热度，扣 100 → `(0, 0)`    |           `hot`           | 热度池已空 → **一级兜底**取最新路 `#203` 补坑 |  `#203`  |        `latest`         |      `true`       |

关键边界约束：

- **0% 权重保底预捞**：即使将 `latest` 配置为 `0%`（纯热度流），召回阶段仍强制为最新路预捞一页候选，防止热榜为空或 Redis 故障时推荐流开天窗。
- **对外字段收敛**：公开接口仅向前端返回实际 `recallSource` 与连续 `position`；`isFallback` 仅在管理后台沙盒预览中展示，供运营观测热榜是否枯竭。

---

### 3.5 主体抽象与路由隔离（登录读者 vs 匿名访客）

严格遵循 [user-accounts.md](./user-accounts.md) 中 `/public/*` 与 `/user/*` 物理隔离不变量（会话 Cookie 固定 `Path=/user`，`/public/*` 永不读登录态且不开放 `credentials`），推荐系统提供两套对称入口并共享底层 `RecommendationsService` 流水线：

| 读者形态                      | 推荐流端点                         | 不感兴趣端点                                                        | 主体标识 `subjectKey`                                  |
| ----------------------------- | ---------------------------------- | ------------------------------------------------------------------- | ------------------------------------------------------ |
| **登录读者**（`@UserAuth()`） | `GET /user/recommendations/feed`   | `POST /user/recommendations/dismiss`（仅传 `workId`）               | `u:<userId>`（跨设备同步游标、短期已推集与长期排除集） |
| **匿名访客**（`@Public()`）   | `GET /public/recommendations/feed` | `POST /public/recommendations/dismiss`（传 `visitorId` + `workId`） | `a:<visitorId>`（未传 `visitorId` 时降级为无状态召回） |

---

## 4. 通用动态配置模块与后台能力

### 4.1 动态配置存储（复用 `modules/app-configs`）

推荐参数统一依托通用动态配置模块持久化与缓存（单表 append-only 快照 + Cache-Aside 24h Redis 缓存 + 版本历史与一键回滚，详见 [app-configs.md](./app-configs.md)）。推荐模块在 `RecommendationsModule` 中显式导入 `AppConfigsModule`，通过 `RecommendationConfigService` 以 `key = 'recommendation.config'` 读写配置。

### 4.2 可配置参数清单（`packages/contracts/src/common/recommendation.ts`）

| 分组          | 参数                                                                     | 默认值              | 生效时机                |
| ------------- | ------------------------------------------------------------------------ | ------------------- | ----------------------- |
| `weights`     | `latest` / `hot`（之和必须为 100）                                       | `60 / 40`           | 实时生效                |
| `latest`      | `backlogResetThreshold`（10–5000）                                       | `200`               | 实时生效                |
| `hot`         | `windowDays`（1–90）、`halfLifeDays`（0.5–30）、`maxRankSize`（50–2000） | `7` / `3` / `500`   | 下次定时任务 / 手动触发 |
| `hot.weights` | `detailView` / `chapterView` / `chapterCompletion` / `favorite`          | `1 / 3 / 10 / 8`    | 下次定时任务 / 手动触发 |
| `recall`      | `candidateMultiplier`（1–10）、`shortTermDedupTtlSec`（60–604800）       | `3` / `21600`（6h） | 实时生效                |

### 4.3 管理后台 `/recommendations`

- **参数配置**：校验配比与范围，发布生成新版本快照并失效缓存，提供「手动重算热度榜」快捷按钮（复用 `POST /admin/jobs/recommendation.heat_refresh/trigger`）。
- **草稿对比预览（只读沙盒）**：
  - 推荐流对比预览（`POST /admin/recommendations/preview/feed`）：并排展示线上配置与草稿配置的召回列表、来源路、兜底标记与实际占比，绝不推进游标与已推集；
  - 热度榜试算预览（`POST /admin/recommendations/preview/hot`）：按草稿热度参数即时试算并对比线上排名升降（`rankDelta`）。
- **版本历史与回滚**：分页查看历史版本与变更备注，经二次确认一键回滚（生成指向目标配置的新版本以保留完整审计链）。
- **效果复盘（`GET /admin/recommendations/metrics`）**：基于 `RecommendationHourlyMetric` 小时预聚合表（主键 `(bucket_hour, content_type, recall_source, position_bucket)`，由定时任务 `recommendation.metrics_refresh` 每小时第 15 分按水位连续物化，查询期零扫描 `AnalyticsEvent` 明细表）与 `RecommendationExclusion`，按 `24h / 7d / 30d` 与 `ALL / MANGA / NOVEL` 分区提供 4 项核心 KPI（有效曝光、CTR、点后开读率、不感兴趣率及环比变化）、双路配置权重 vs 实际曝光占比对比表、规则诊断建议、叠加 `AppConfig` 版本发布竖线的双路趋势折线图与顺位衰减分布。

---

## 5. 归因埋点契约

推荐流每条返回 `requestId`、`recallSource` 与 `position`（1-based），配合 `POST /public/analytics/events`（单条）与 `POST /public/analytics/events/batch`（批量，单批 1–100 条，支持批内与库内 `eventId` 去重入库，推荐用于卡片曝光聚合上报）完成归因闭环：

- **推荐曝光 / 点击**：新增严格校验的自定义事件 `moelian.rec_impression` 与 `moelian.rec_click`（携带 `workId` 与 `{ requestId, recallSource, position }`）；
- **后续转化归因**：现有阅读事件（`detail` / `chapter` / `chapter_complete`）支持可选 `attribution` 字段透传推荐来源，用于按 `recallSource` + `position` 统计点击率（CTR）与首章完读率。
