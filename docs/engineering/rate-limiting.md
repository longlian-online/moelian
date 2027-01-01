# 全站统一动态限流与访问防护架构设计

本文档定义 Moelian 跨端动态限流与访问防护子系统的端到端架构：契约驱动的全站策略目录、增量覆写配置模型、后端单一限流守卫与单例 Redis 计数桶、按策略键分桶的实时遥测体系，以及管理后台工作台与主站 429 交互约定。

关联专题：

- [app-configs.md](./app-configs.md) — 底层 `AppConfig` 不可变快照表、Redis Cache-Aside 与并发版本号控制
- [contracts.md](../agents/contracts.md) — 契约包同构边界与 `defineMeta` 路由元数据约定
- [api.md](../agents/api.md) — 后端四层单向依赖流（`modules → infra`）与安全守卫注册表模式
- [admin.md](../agents/admin.md) — 管理端薄路由、受控浮层显隐分离与图表/表格组件规范

## 一、模块定位与防护边界

### 1. 分层职责划分

| 防护层           | 负责组件                                                  | 职责范围                                                                                     |
| ---------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| **边缘网关层**   | EdgeOne 图床限速 + OpenResty 源站兜底                     | 拦截极端并发洪峰与恶意高频图片回源，保护带宽与源站连接池                                     |
| **HTTP 入口层**  | `AppRateLimitGuard` + `modules/rate-limits`（本文档核心） | 全站公开、读者与认证接口的单 IP 固定窗限流、超限独立冷却与可选全站小时预算软降级/硬熔断      |
| **业务配额层**   | `VerificationService`、`UsersService` 等领域服务          | 与业务状态强耦合的长期配额：邮箱验证码自然日 400 封 SES 硬上限（失败原子回滚）、登录失败退避 |
| **存储减压辅助** | `ChaptersService` + `ResourceUrlService`（正交缓存能力）  | 章节 COS 清单/小说索引 30 分钟 Redis 缓存（按不可变资源键隔离），每次请求仍实时签发图片链接  |

### 2. 端到端四层架构拓扑

严格遵循 `modules/ → infra/` 单向依赖流，通过 `RateLimitEvaluatorRegistry` 注册表反转解耦底座与业务领域：

```mermaid
flowchart TB
  subgraph Contracts["@moelian/contracts（纯同构单一真源）"]
    OM["openapi({ method, path, summary, tags })"]
    RLM["rateLimit({ key?, label?, unit?, featured?, defaultRule })"]
    CAT["collectRateLimitCatalog(contract) -> RateLimitCatalogEntry[]"]
    RES["resolveEffectiveRateLimitRule(ruleKey, config, catalogByKey)"]
    OM --> CAT
    RLM --> CAT
  end

  subgraph Infra["apps/api/src/infra/security（无业务依赖底座）"]
    GUARD["AppRateLimitGuard（唯一全局 APP_GUARD，WeakMap O(1) 路由解析）"]
    REG["RateLimitEvaluatorRegistry"]
    STOR["RedisRateLimitStorage（全局单例 Lua 双键桶 + 自维护内存降级）"]
    DEC["@SkipRateLimit() / @RateLimit(...)"]
    GUARD --> REG
    GUARD -.-> DEC
  end

  subgraph Modules["apps/api/src/modules/rate-limits（动态防护领域）"]
    EVAL["RateLimitEvaluatorService（实现并注册至 Registry）"]
    CFG["RateLimitConfigService（AppConfig 增量覆写 + 5s 本地短缓存）"]
    MET["RateLimitMetricsService（按 ruleKey 分桶 Redis 遥测与水位）"]
    CTRL["AdminRateLimitsController（/admin/rate-limits/* 5 端点）"]
    EVAL --> CFG
    EVAL --> MET
    EVAL --> STOR
    EVAL -.->|"启动注册"| REG
    CTRL --> CFG
    CTRL --> MET
  end

  subgraph Clients["前端消费端"]
    ADMIN["apps/admin/src/features/rate-limits（规则目录 + 统一抽屉 + 复盘 + 回滚）"]
    MAIN["apps/main（orpcError.ts + RateLimitState.vue + 预取退避）"]
  end

  CAT -->|"启动期构建 O(1) 路由索引"| GUARD
  CAT -->|"下发受管策略目录"| CFG
  RES --> EVAL
  RES --> ADMIN
  CTRL <--> ADMIN
  GUARD -->|"统一 429 + Retry-After"| MAIN
```

## 二、契约驱动的策略目录与数据模型（`@moelian/contracts`）

### 1. 自动目录采集（`packages/contracts/src/rate-limit-meta.ts`）

与 [body-limit.ts](../../packages/contracts/src/body-limit.ts) 同构，使用 `@orpc/contract` 的 `defineMeta('rateLimit', ...)` 与 `getOpenAPIMeta`：

- `collectRateLimitCatalog(contract)` 递归遍历整个契约树，自动纳入 `public`、`user`、`auth` 三个域的全部 `ProcedureContract`，并强制跳过 `admin` 域与 `/admin/*` 路径（避免管理端误锁自身）。
- 首条合成系统策略固定为 `global.default`（`domain: 'system'`），作为全站未独立配置接口的统一兜底。
- **元数据映射规则**：
  - `routes[].method` / `path` / `summary` 直接读取 OpenAPI 元数据，保证与 `/openapi.json`、Scalar 文档零漂移。
  - `ruleKey` 默认取契约节点路径（如 `public.chapters.getContent`、`public.works.suggest`）；若多个接口声明相同 `meta.key`，目录自动聚合其 `routes` 列表并共用同一计数桶与后台配置项。
  - `hasExplicitDefault` 标识契约是否显式声明了 `rateLimit(...)`；**未显式声明 `rateLimit(...)` 的受管接口同样自动进入目录**，随时可在管理端动态新增覆写，无需改动业务代码或发版。
- **启动期 fail-fast 校验**：共享同一 `meta.key` 的多条路由若声明了不一致的 `defaultRule` 或混合省略声明，采集期立即抛错（并由 `packages/contracts/tests/rate-limit.spec.ts` 拦截）。

### 2. 通用规则与增量覆写模型（`packages/contracts/src/common/rate-limit.ts`）

| Schema                         | 核心字段与校验约束                                                                                                                                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PerIpRateLimitSchema`         | `windowSeconds`（10–3600）、`maxRequests`（1–1000）、`blockSeconds`（0–3600，`0` 表示超限后拦截至当前时间窗结束）                                             |
| `GlobalHourlyBudgetSchema`     | `enabled`、`softLimit`（50–200000）、`degradedPerIpLimit`（1–300）、`hardLimit`（100–500000 或 `null` 关闭硬熔断）                                            |
| `RateLimitRuleSchema`          | `enabled`、`perIp`、`globalHourlyBudget: nullable`、`message?`（1–80 字）；启用小时预算时强制 `degradedPerIpLimit <= maxRequests` 且 `hardLimit >= softLimit` |
| `DynamicRateLimitConfigSchema` | `{ schemaVersion: 1, overrides: Record<RuleKey, RateLimitRule> }`，持久化至 `AppConfig`（键名 `security.dynamic_rate_limits`）                                |

### 3. 生效规则优先级与默认剥离

后端评估与管理端渲染共用纯函数 `resolveEffectiveRateLimitRule(ruleKey, config, catalogByKey)`：

1. `config.overrides[ruleKey]`（管理端线上覆写，优先级最高）
2. `catalogEntry.defaultRule`（当 `entry.hasExplicitDefault === true` 时生效）
3. `config.overrides['global.default'] ?? DEFAULT_GLOBAL_RATE_LIMIT_RULE`（全站兜底，默认 `300 次 / 60s`）

修改 `global.default` 时，所有未声明显式默认且未单独覆写的普通接口同步继承新兜底；发布配置时服务端校验所有 `overrides` 键存在于当前目录（未知键返回 `400 BAD_REQUEST`），并自动剥离与显式默认完全一致的冗余覆写。

### 4. 统一 429 响应协议

全站所有 HTTP 限流拦截均返回一致协议：

- 状态码：`429 Too Many Requests`
- 响应头：`Retry-After: <retryAfterSeconds>`（已纳入 CORS `Access-Control-Expose-Headers`）
- 响应体（严格 4 键 `ORPCErrorJSON`）：
  ```json
  {
    "defined": true,
    "code": "TOO_MANY_REQUESTS",
    "message": "翻阅太快啦，休息一下再继续阅读吧",
    "data": {
      "retryAfterSeconds": 60,
      "scope": "ip",
      "ruleKey": "public.chapters.getContent"
    }
  }
  ```
  其中 `scope` 为 `'ip'`（单 IP 超限或冷却）或 `'global'`（全站小时预算硬熔断）。

## 三、后端执行引擎与存储设计（`@moelian/api`）

### 1. O(1) 路由解析（`AppRateLimitGuard`）

`@orpc/nest` 的 `@Implement(contractNode)` 会将规范化 Nest 路径与 HTTP 方法写入 handler 的标准 `path` / `method` 元数据。`AppRateLimitGuard`（[rate-limit.guard.ts](../../apps/api/src/infra/security/rate-limit.guard.ts)）据此实现零控制器样板、零热路径正则匹配：

1. 模块加载期依据 `collectRateLimitCatalog(contract)` 构建静态映射 `ROUTE_TO_RULE_KEY`（键为 `${METHOD} ${toNestPattern(path)}`，例如 `GET /public/chapters/:id/content -> public.chapters.getContent`）。
2. 请求进入 `canActivate(context)` 时，以 `context.getHandler()` 为键查 `WeakMap` 缓存；首次访问按以下顺序解析目标并缓存：
   - 存在 `@SkipRateLimit()`（挂载于 `HealthController`、`DocsController`、`LocalStorageDevController`）→ 直接放行；
   - 存在 `@RateLimit(spec)`（供非契约技术路由或烟测路由声明内联限流）→ 走内联规则；
   - 路径匹配 `/admin` 或 `/admin/*` → 自动豁免放行；
   - 以 `${METHOD} ${fullPath}` 查 `ROUTE_TO_RULE_KEY` → 命中对应 `ruleKey`，未命中回落 `global.default`。
3. 提取真实客户端 IP（受 `API_TRUST_PROXY` 代理信任链保护），委托 `RateLimitEvaluatorRegistry.evaluate(...)`。单请求仅执行一次主策略计数，不重复叠加。

> 当轻量单测模块仅导入 `SecurityModule` 而未导入 `RateLimitsModule` 时，`RateLimitEvaluatorRegistry` 自动降级直连单例 `RedisRateLimitStorage` 执行契约默认或内联规则，无需手工 mock。

### 2. 评估管线与三阶段预算保护（`RateLimitEvaluatorService`）

```mermaid
flowchart LR
  IN["evaluate(ruleKey, ip)"] --> CFG["读取配置 (5s 单调时钟本地缓存 -> AppConfigsService)"]
  CFG --> RES["resolveEffectiveRateLimitRule -> rule & source"]
  RES --> HARD{"budget.enabled 且<br/>本小时放行 >= hardLimit?"}
  HARD -->|"是"| G429["recordBlocked -> 返回 429<br/>scope=global, retryAfter∈[15,300]s"]
  HARD -->|"否"| SOFT{"budget.enabled 且<br/>本小时放行 >= softLimit?"}
  SOFT -->|"是"| EFF1["effectiveLimit = min(maxRequests, degradedPerIpLimit)"]
  SOFT -->|"否"| EN{"rule.enabled?"}
  EN -->|"否"| ALLOW0["按需 recordAllowed 并放行"]
  EN -->|"是"| EFF2["effectiveLimit = maxRequests"]
  EFF1 --> LUA["单例 RedisRateLimitStorage.increment(...)"]
  EFF2 --> LUA
  LUA -->|"isBlocked"| IP429["recordBlocked -> 返回 429<br/>scope=ip, retryAfter=blockTtl"]
  LUA -->|"放行"| ALLOW1["按需 recordAllowed(windowHits) 并放行"]
```

- **硬熔断重试间隔**：`secondsUntilNextHour(nowMs)` 裁剪至 `[15, 300]` 秒，既引导客户端在整点附近重试，又避免单次返回过长等待。
- **软降级接管**：即使管理员临时关闭了某策略的单 IP 常规开关，只要开启了 `globalHourlyBudget` 且本小时水位越过 `softLimit`，守卫仍会自动按 `degradedPerIpLimit` 接管单 IP 限流保护。

### 3. 单例 `RedisRateLimitStorage`（Lua 原子桶 + 内存降级）

[redis-rate-limit.storage.ts](../../apps/api/src/infra/security/redis-rate-limit.storage.ts) 作为全局单例由 `SecurityModule` 导出，`RateLimitEvaluatorService` 与 `RateLimitEvaluatorRegistry` 共享同一实例：

- **双键同槽 Hash Tag**：
  - 计数键：`${prefix}:rl:bucket:{${ruleKey}:${ip}}:hits`
  - 冷却键：`${prefix}:rl:bucket:{${ruleKey}:${ip}}:block`
    相同 `{${ruleKey}:${ip}}` 保证 Redis Cluster 下双键 Lua 脚本无 `CROSSSLOT`。
- **原子语义**：若 `blockKey` 存活直接返回剩余冷却秒数；否则 `INCR hitsKey`（首次设 `PEXPIRE`）。超限时若 `blockMs > 0` 则写入 `blockKey` 并 `DEL hitsKey`（杜绝窗口边界踩点连刷，冷却结束后开启全新窗口）；若 `blockMs = 0` 则拦截至当前窗末。
- **故障自愈降级**：未配置 `REDIS_URL`、Redis 断连或脚本返回异常时记录节流告警日志并平滑回退进程内 `MemoryRateLimitFallback`（语义与 Lua 完全一致，内置不阻塞进程退出的 60s 过期清扫定时器并在 `onApplicationShutdown` 释放定时器与桶表）。

### 4. 配置并发控制与版本历史（`RateLimitConfigService`）

- **5 秒本地短缓存**：热路径通过 `performance.now()` 维持 5 秒单调时钟本地快照，修改或回滚时立即刷新本机缓存；多节点最晚 5 秒收敛，不引入 Pub/Sub 复杂度。
- **乐观并发锁**：`PUT /admin/rate-limits/config` 支持传入当前页面读取到的 `expectedVersion`，经 `AppConfigsService.set` 在 `pg_advisory_xact_lock` 事务内原子比对最新版本，若已被其他管理员更新立即返回 `409 CONFIG_VERSION_CONFLICT`。
- **版本差异审计**：`listVersions` 自动比对相邻快照，生成 `changedKeys`（受影响策略键列表）与人类可读 `summary`；回滚通过追加新版本号实现，完整保留审计链。

## 四、按 `ruleKey` 分桶的 Redis 遥测体系

[rate-limit-metrics.service.ts](../../apps/api/src/modules/rate-limits/rate-limit-metrics.service.ts) 在 Redis 维护全站限流遥测，零新增数据库表，所有时间桶统一按 `SITE_TIME_ZONE`（`Asia/Shanghai`）对齐：

### 1. Redis 键结构（前缀 `${prefix}:rl:m:`）

| Key 模板                                    | 数据结构    | TTL     | 用途与 Cluster 约束                                                    |
| ------------------------------------------- | ----------- | ------- | ---------------------------------------------------------------------- |
| `{${ruleKey}}:hour:${yyyyMMddHH}`           | Hash        | 7d + 1h | `allowed` / `blocked` 小时计数（同时作为小时预算实时水位真源）         |
| `{${ruleKey}:blocked-hll}:${yyyyMMddHH}`    | HyperLogLog | 48h     | 24 小时独立拦截 IP 估算；同 `ruleKey` 共用 Hash Tag 支持多键 `PFCOUNT` |
| `{${ruleKey}}:top-blocked:${yyyyMMdd}`      | ZSet        | 48h     | 按日高频 429 拦截来源 IP 榜（合并今昨两日取 Top 10）                   |
| `{${ruleKey}}:top-blocked-last:${yyyyMMdd}` | Hash        | 48h     | 拦截 IP 最近一次触发时间戳（ms）                                       |
| `{${ruleKey}}:top-active:${yyyyMMdd}`       | ZSet        | 48h     | 按日高活跃放行来源 IP 榜（辅助识别慢速爬虫）                           |
| `{${ruleKey}}:top-active-peak:${yyyyMMdd}`  | Hash (Lua)  | 48h     | 单 IP 单时间窗历史最高命中数（经 Lua 比较取最大值）                    |

### 2. 两档写入策略与 7 日基线口径

- **性能保护两档采集**：
  - **429 拦截（`recordBlocked`）**：任意策略触发 429 必写（低频高价值）。
  - **放行计数（`recordAllowed`）**：仅对「开启了 `globalHourlyBudget`」、「标记 `featured: true`」或「存在线上覆写」的策略通过单次 `pipeline` 写入，避免给普通低频接口带来多余写放大；所有指标读写异常均捕获告警，不阻断业务请求。
- **统计口径**：
  - `collectedHours`：近 168 小时内存在放行或拦截活动的有效小时数；
  - `peak7dHour` / `p957dHour`：近 7 天有效小时放行峰值与 P95；
  - `eveningAvg7dHour`：近 7 天北京时间 `19:00–23:59` 晚高峰有效小时均值；
  - `blockRate7d`：`total7dBlocked / (total7dRequests + total7dBlocked)`（无样本时为 `null`）；
  - `versionMarkers`：仅标注涉及当前 `ruleKey`（或当该策略继承兜底时涉及 `global.default`）的版本发布锚点。

## 五、管理端工作台与主站消费约定

### 1. 管理端接口（`packages/contracts/src/admin/rate-limits.ts`）

| 方法与路径                                            | 说明                                                                         |
| ----------------------------------------------------- | ---------------------------------------------------------------------------- |
| `GET /admin/rate-limits/config`                       | 返回生效版本号、增量 `config`、全量 `catalog` 与实时 `liveBudgets`           |
| `PUT /admin/rate-limits/config`（上限 `64 KiB`）      | 提交新版 `overrides`、`expectedVersion` 与 `note` 并立即刷新缓存             |
| `GET /admin/rate-limits/versions`                     | 分页查询不可变版本快照、涉及 `changedKeys` 与 `summary`                      |
| `POST /admin/rate-limits/versions/{version}/rollback` | 一键回滚至目标版本（追加新版本号并刷新缓存）                                 |
| `GET /admin/rate-limits/metrics`                      | 按 `ruleKey` + `range`（`24h` / `7d`）返回汇总、趋势、版本锚点与双 Top IP 榜 |

### 2. 管理端工作台结构（`apps/admin/src/features/rate-limits/`）

路由位于 [rate-limits.tsx](../../apps/admin/src/routes/_authenticated/rate-limits.tsx)，状态由 [search.ts](../../apps/admin/src/features/rate-limits/search.ts) 的 Zod Search Schema（`tab`、`page`、`ruleKey`、`metricsRange`、`domain`、`q`、`budgetOnly`、`overrideOnly`）驱动：

- **草稿态模型**：[RateLimitPage.tsx](../../apps/admin/src/features/rate-limits/RateLimitPage.tsx) 以 `draftOverrides: Record<string, RateLimitRule> | null` 表示本地草稿（`null` 时自动镜像线上最新快照，零 `useEffect` 状态同步），配合 `useDirtyLeaveBlocker` 防止未发布误离页。
- **规则目录（[RateLimitCatalogTab.tsx](../../apps/admin/src/features/rate-limits/RateLimitCatalogTab.tsx)）**：顶部展示「全站默认兜底」「受管策略覆盖」「小时预算最高水位」三张摘要卡，下方提供关键词/接口域/小时预算/覆写筛选与 `<DataTable>` 策略目录表（含来源标签、行内快速开关、恢复默认与一键跳复盘）。
- **单一复用配置抽屉（[RateLimitRuleDrawer.tsx](../../apps/admin/src/features/rate-limits/RateLimitRuleDrawer.tsx)）**：严守浮层显隐布尔与编辑 `ruleKey` 载荷分离；提供契约默认对照与一键恢复、单 IP 窗口/上限/冷却参数、可选全站小时预算开关与三阶段压力预览、自定义 429 文案与实时线协议 JSON 预览。
- **发布确认与复盘回滚**：[RateLimitPublishDialog.tsx](../../apps/admin/src/features/rate-limits/RateLimitPublishDialog.tsx) 按 `ruleKey` 列出 Before → After Diff 并附带 `expectedVersion` 提交；[RateLimitMetricsTab.tsx](../../apps/admin/src/features/rate-limits/RateLimitMetricsTab.tsx) 支持下拉切换任意 `ruleKey` 查看趋势与 Top IP；[RateLimitVersionsTab.tsx](../../apps/admin/src/features/rate-limits/RateLimitVersionsTab.tsx) 展示 `changedKeys` 标签并支持二次确认回滚。

### 3. 主站消费约定（`apps/main`）

- [orpcError.ts](../../apps/main/app/utils/orpcError.ts) 统一识别 `TOO_MANY_REQUESTS` / HTTP `429`，提取 `data.retryAfterSeconds`（兜底读 `Retry-After` 响应头）与 `data.scope`（`'ip' | 'global'`）。
- 漫画/小说章节阅读页与 [RateLimitState.vue](../../apps/main/app/components/common/RateLimitState.vue)、[chapter-prefetch.ts](../../apps/main/app/lib/reader/chapter-prefetch.ts) 在触发 429 时展示友好倒计时恢复界面并自动退避下一话预取。

## 六、代码职责地图、新接口接入与验证清单

### 1. 目录与文件落点

```text
packages/contracts/src/
├── rate-limit-meta.ts                      # rateLimit() 元数据与 collectRateLimitCatalog()
├── common/rate-limit.ts                    # RateLimitRule / DynamicRateLimitConfig / resolveEffectiveRateLimitRule
└── admin/rate-limits.ts                    # /admin/rate-limits/* 5 个管理端契约

apps/api/src/
├── infra/security/
│   ├── rate-limit.decorator.ts             # @SkipRateLimit() 与 @RateLimit(...)
│   ├── rate-limit-evaluator.ts             # RateLimitEvaluatorRegistry（含无模块降级评估）
│   ├── rate-limit.guard.ts                 # AppRateLimitGuard（全局唯一限流 APP_GUARD）
│   ├── redis-rate-limit.storage.ts         # 全局单例 Redis Lua 桶与内存降级存储
│   └── security.module.ts                  # 注册单一守卫并导出存储与注册表
└── modules/rate-limits/
    ├── rate-limits.module.ts               # 导出 Config / Metrics / Evaluator 三个顶层 Service
    ├── admin-rate-limits.controller.ts     # /admin/rate-limits/* oRPC 入口与实时水位拼装
    ├── rate-limit-config.service.ts        # 策略目录校验、5s 缓存、乐观锁发布与版本历史
    ├── rate-limit-evaluator.service.ts     # 通用评估引擎（单 IP + 可选小时预算软降级/硬熔断）
    ├── rate-limit-metrics.service.ts       # 按 ruleKey 分桶的 Redis 遥测与实时水位聚合
    ├── rate-limit-bucket.helper.ts         # 站点时区桶计算、预算状态与变更摘要纯函数
    ├── rate-limits.constants.ts            # AppConfig 键、TTL 常量与 Cluster Hash Tag 键构造器
    └── rate-limits.mapper.ts               # AppConfig 快照 -> 管理端 DTO 转换

apps/admin/src/features/rate-limits/
├── search.ts                               # Zod URL 参数与 Query Options 工厂
├── rate-limit-form.ts                      # 规则校验、覆写归一化与按 ruleKey Diff 纯函数
├── RateLimitPage.tsx                       # 草稿状态管理、Tab 切换、发布与回滚编排
├── RateLimitCatalogTab.tsx                 # 摘要卡片、多维筛选与契约策略目录表
├── RateLimitRuleDrawer.tsx                 # 单一复用策略配置抽屉与 429 协议预览
├── RateLimitMetricsTab.tsx                 # 按 ruleKey 切换的趋势图与 Top IP 双表
├── RateLimitVersionsTab.tsx                # 版本历史与一键回滚表
├── RateLimitPublishDialog.tsx              # Before/After Diff 发布确认弹窗
└── RateLimitGuideDrawer.tsx                # 分层防护口径动态联动说明抽屉
```

### 2. 新接口接入方式

- **普通公开/用户接口**：只需正常在 `@moelian/contracts` 声明 `openapi({ method, path, summary })`，无需编写任何限流代码或控制器装饰器，重启 API 即自动进入受管目录并继承 `global.default`，运营可随时在后台动态调整。
- **需专属默认限流的接口**：在对应契约过程添加 `.meta(rateLimit({ label?, unit?, featured?, defaultRule }))`。
- **多路由共享同一计数桶**：在同组契约过程传入相同的 `key` 与一致的 `defaultRule`。
- **平台探针或开发静态路由豁免**：在控制器或方法上添加 `@SkipRateLimit()`。

### 3. 改动必跑验收矩阵

- **契约与架构门禁**：
  `pnpm exec vitest run --project contracts --project boundaries`
- **后端单测与全契约 E2E**：
  `pnpm exec vitest run apps/api/tests/unit/infra/redis-rate-limit.spec.ts apps/api/tests/unit/modules/rate-limits.spec.ts apps/api/tests/e2e/foundation-smoke.spec.ts apps/api/tests/e2e/api-full-contract.spec.ts`
- **真实 PG + Redis 集成测试**：
  `pnpm test:integration`
- **管理端与主站单测**：
  `pnpm exec vitest run apps/admin/tests/features/rate-limits/rate-limits.test.tsx --project main`
- **全量静态门禁与三端生产构建**：
  `pnpm check && pnpm build:api && node apps/api/tests/smoke/production-boot.mjs && pnpm build:admin && pnpm build:main`
