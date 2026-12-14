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
| 长期排除集 `RecommendationExclusion`                                                 | **PostgreSQL + Redis** | PG 持久真源（支持 `Dismissed` / `Completed` / 预留 `Bookshelf`）；Redis 仅作 7 天读穿透热缓存（带 `__empty__` 哨兵防穿透），冷访客自动淘汰释放内存                                                       |
| 分区热度榜（`ALL` / `MANGA` / `NOVEL`）                                              | **Redis ZSET**         | 定时任务按 `WorkHourlyMetric` 周期重算，临时 Key + `RENAME` 原子切换，TTL 48 小时；不可读时热度路返回空，由最新路 100% 兜底                                                                              |
| 最新路双指针 `head` / `tail`                                                         | **Redis Hash**         | 按 `(subject, scope)` 分区存储，滑动续期 90 天；不可读时降级为按 `id DESC` 拉取最新一批                                                                                                                  |
| 短期已推集                                                                           | **Redis ZSET**         | 按 `(subject, scope)` 存储本轮全部下发作品（含最新路与热度路），以单条独立到期时间戳为 score；仅热度路（及未来兴趣路）读取过滤，防止新作刚从最新路推出又立刻从热度路撞脸；最新路仍仅靠双指针保证兜底能力 |

---

## 2. 召回通道与可扩展抽象

| 召回路                         | 数据源     | 排序依据                          | 推进 / 防重机制                                      | 定位                                                                                           |
| ------------------------------ | ---------- | --------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **最新路（`latest`）**         | PostgreSQL | 作品自增 `id`                     | **双指针（`head` / `tail`）**，触底单次回卷至 `head` | 保证新作曝光 + **全局兜底**（`isFallback: true`）                                              |
| **热度路（`hot`）**            | Redis ZSET | 窗口期加权互动分 + 指数半衰期衰减 | **短期已推集（单条独立 TTL）**                       | 提供高口碑内容，榜单动态重排不错位                                                             |
| **兴趣路（`interest`，预留）** | Redis      | 用户标签画像 × 标签热榜           | **短期已推集（单条独立 TTL）**                       | 契约枚举与混排器已预留；后续新增 `RecallChannel` 实现并注册至 `RECALL_CHANNELS_TOKEN` 即可接入 |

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

由定时任务 `recommendation.heat_refresh`（`apps/api/src/jobs/recommendation-heat/`，每小时第 10 分触发，紧跟 `work-metrics.hourly`，支持管理后台手动触发）按站点时区 `SITE_TIME_ZONE` 汇总近 `windowDays` 天的 `WorkHourlyMetric`：

$$\text{score}(w) = \sum_{d=0}^{\text{windowDays}-1} \Big(\text{detail\_views}_{w,d} \cdot w_{\text{detail}} + \text{chapter\_views}_{w,d} \cdot w_{\text{chapter}} + \text{chapter\_completions}_{w,d} \cdot w_{\text{complete}} + \text{favorites}_{w,d} \cdot w_{\text{favorite}}\Big) \times 0.5^{\frac{d}{\text{halfLifeDays}}}$$

- 收藏权重位 `favorite` 已在配置模型与公式中预留（当前源数据为 0，待服务端书架/收藏接入后直接生效）。
- 计算完成后按 `maxRankSize` 截断，分别通过临时 Key + `RENAME` 原子切换写入 `rec:hot:all`、`rec:hot:manga`、`rec:hot:novel`，并记录 `rec:hot:meta` 供后台展示。

### 3.3 通用平滑加权混排与全局兜底

`apps/api/src/modules/recommendations/recommendation-mixer.helper.ts` 采用**平滑加权轮询（Smooth Weighted Round-Robin）**按各通道权重生成均匀穿插槽位（天然支持双路、三路及任意 N 路配比）：

- 跨路去重保留首次命中位置；
- 非兜底通道候选不足时记录 `intendedSource`，统一从 `latest` 兜底补齐并标注 `isFallback: true`；
- 若 `latest` 初次预捞池仍不足，触发一次 `recallFallback` 补拉差额。

---

## 4. 通用动态配置模块与后台能力

### 4.1 通用动态配置模块（`apps/api/src/modules/app-configs/`）

- **单表 append-only 模型**：`AppConfig` 以 `(key, version)` 唯一约束存储不可变快照，每次 `set` 或 `rollback` 均在事务内追加 `version + 1` 新行；读当前配置取 `ORDER BY version DESC LIMIT 1`，查历史版本直接对同表分页。
- **Cache-Aside 策略**：`AppConfigsService.get()` 优先读 Redis（Key `${prefix}:app-config:${key}`，TTL 24 小时），未命中回源 PostgreSQL 并回填；`set()` 与 `rollback()` 写库后主动 `DEL` 缓存键，避免并发写乱序覆写。
- 推荐模块通过显式导入 `AppConfigsModule`，在 `RecommendationConfigService` 中以 `key = 'recommendation.config'` 读写配置。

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

---

## 5. 归因埋点契约

推荐流每条返回 `requestId`、`recallSource` 与 `position`（1-based），配合 `POST /public/analytics/events` 完成归因闭环：

- **推荐曝光 / 点击**：新增严格校验的自定义事件 `moelian.rec_impression` 与 `moelian.rec_click`（携带 `workId` 与 `{ requestId, recallSource, position }`）；
- **后续转化归因**：现有阅读事件（`detail` / `chapter` / `chapter_complete`）支持可选 `attribution` 字段透传推荐来源，用于按 `recallSource` + `position` 统计点击率（CTR）与首章完读率。
