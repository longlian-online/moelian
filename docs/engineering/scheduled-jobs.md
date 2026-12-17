# 定时任务架构规范与顶层封装设计

本文档定义 `@moelian/api` 后台定时任务的开发约束、基于 `@nestjs/locks` + Redis 的分布式锁机制、顶层执行器封装与手动触发接口设计。

## 一、设计总览与四项约束

| 约束维度           | 核心规则                                                                             | 目标                                         |
| ------------------ | ------------------------------------------------------------------------------------ | -------------------------------------------- |
| **Scheduler 薄壳** | `*.scheduler.ts` 只声明 `@Cron`、注册任务并委托 `JobRunnerService`                   | 零业务逻辑、零重复开关与日志                 |
| **固定时间入参**   | 供定时任务调用的 `Service` 方法统一签名 `(runAt: Date) => Promise<T>`                | 禁止隐式读当前时间，支持回放                 |
| **强幂等性**       | 相同 `runAt` 连续执行 N 次，最终持久化结果与首次执行完全等价                         | 重试、补跑、并发故障恢复安全                 |
| **可控调试入口**   | 默认 `allowManualTrigger: false`；显式开放的任务支持传自定义 `runAt` 触发            | 方便联调与回归测试，生产可控                 |
| **避峰调度窗口**   | `Asia/Shanghai` 下 `21:00–次日 01:00` 为阅读高峰期，清理/重任务安排在 `05:00` 低峰期 | 详见 [api.md](../agents/api.md) 运行时段约定 |

### 时间派生与幂等分类

```mermaid
flowchart LR
  RunAt["统一入参 runAt: Date"] --> W1["聚合 / 快照类 (如小时热度汇总)"]
  RunAt --> W2["清理 / 删除类 (如过期资源、会话)"]
  RunAt --> W3["状态流转 / 通知类 (后续扩展场景)"]

  W1 --> P1["单事务 DELETE + INSERT / UPSERT (按确定性时间窗口全量覆盖)"]
  W2 --> P2["基于 runAt 计算确定性 cutoff (外部副作用按真实执行时刻抢占再删除)"]
  W3 --> P3["唯一幂等键或条件更新 (WHERE status = Pending)"]
```

## 二、分层依赖架构（无环 DAG）

严格遵循 [api.md](../agents/api.md) 单向依赖边界：`src/jobs → src/modules → src/infra`。`modules/jobs` 通过 `infra/scheduler` 的注册表解耦，**绝不反向导入 `src/jobs/*`**。

```mermaid
flowchart TB
  subgraph Jobs["src/jobs/* (定时调度层)"]
    CS["CleanupScheduler (cleanup.expired_resources / sessions)"]
    WS["WorkMetricsScheduler (work-metrics.hourly / daily / weekly)"]
  end

  subgraph Modules["src/modules/* (业务领域层)"]
    AJC["AdminJobsController (GET /admin/jobs · POST /admin/jobs/{name}/trigger)"]
    RS["ResourcesService.cleanExpiredResources(runAt)"]
    SS["SessionsService.cleanExpired(runAt)"]
    AS["AnalyticsMetricsService.refresh{Hourly,Daily,Weekly}Metrics(runAt)"]
  end

  subgraph InfraScheduler["src/infra/scheduler (@Global 调度底座)"]
    REG["JobRegistryService (Map: name -> RegisteredScheduledJobSpec)"]
    RUN["JobRunnerService (开关 / 编排 / 日志 / OTel / 停机排空)"]
  end

  subgraph InfraLock["src/infra/lock (@Global 通用分布式锁底座)"]
    NL["@nestjs/locks LocksModule (Locks / LocksStorage / 自动续租 / 内存回退)"]
    RLS["RedisLockStore (实现 LockStore: 原子 Lua + fencing token)"]
  end

  subgraph InfraBase["src/infra/* (基础技术底座)"]
    REDIS["infra/redis: REDIS_CLIENT (ioredis)"]
    OBS["infra/observability: AppLoggerService + OTel"]
    CFG["infra/config: AppConfigService"]
  end

  CS --> RS
  CS --> SS
  WS --> AS

  CS -. "OnModuleInit 注册" .-> REG
  WS -. "OnModuleInit 注册" .-> REG
  CS --> RUN
  WS --> RUN

  AJC --> REG
  AJC --> RUN

  RUN --> NL
  RUN --> OBS
  RUN --> CFG
  RLS -. "注册 LockStore" .-> NL
  RLS --> REDIS
  RS -. "其他业务按需复用 Locks" .-> NL
```

### 目录槽位规划

```text
apps/api/src/
├── infra/
│   ├── redis/                              # @Global() 纯 Redis 连接底座
│   │   ├── redis.module.ts                 # 客户端初始化与 OnApplicationShutdown 优雅关闭
│   │   └── redis.tokens.ts                 # REDIS_CLIENT
│   ├── lock/                               # @Global() 通用分布式锁底座（基于 NestJS 官方 @nestjs/locks）
│   │   ├── lock.module.ts                  # 导入导出 LocksModule.forRoot()，按 REDIS_CLIENT 注册驱动
│   │   └── redis-lock.store.ts             # 实现 LockStore（Lua 原子加锁/续租/归属释放 + fencing token）
│   └── scheduler/                          # @Global() 定时任务底座（零 Redis / DB 耦合）
│       ├── scheduler.module.ts
│       ├── job-runner.service.ts           # 顶层执行器（委托 @nestjs/locks Locks.withLock）
│       └── job-registry.service.ts         # 任务注册表（入参默认值一次归一化）
├── modules/
│   └── jobs/                               # 管理端查询与手动触发入口
│       ├── jobs.module.ts
│       └── admin-jobs.controller.ts
└── jobs/
    ├── cleanup/                            # 拆为资源清理 + 会话清理两个任务
    └── work-metrics/                       # 小时热度汇总任务
```

### 注册表分发流程

```mermaid
flowchart LR
  R_API["AdminJobsController"] -->|"get(name)"| R_MAP["JobRegistryService (Map)"]
  R_MAP -->|"不存在 / allowManualTrigger=false"| R_404["404 NOT_FOUND"]
  R_MAP -->|"唯一匹配"| R_RUN["await JobRunnerService.execute()"]
  R_RUN -->|"返回状态 / 耗时 / 结果摘要"| R_API
```

## 三、核心模型与 Service 职能

### 1. 类与模型关系

```mermaid
classDiagram
  class AdminJobItem {
    +string name
    +number ttlSec
    +boolean allowManualTrigger
  }

  class RegisteredScheduledJobSpec {
    +run(runAt: Date) Promise~AdminJobResultSummary~
  }

  class JobExecutionOptions {
    +trigger: cron | manual
    +Date runAt
    +number? operatorId
  }

  class LockStore {
    <<interface @nestjs/locks>>
    +acquire(key, owner, ttl) Promise~LockAcquireResult~
    +renew(key, owner, ttl) Promise~boolean~
    +release(key, owner) Promise~boolean~
  }

  class RedisLockStore {
    +acquire(key, owner, ttl) Promise~LockAcquireResult~
    +renew(key, owner, ttl) Promise~boolean~
    +release(key, owner) Promise~boolean~
  }

  class Locks {
    <<@nestjs/locks>>
    +acquire(key, options) Promise~Lock | null~
    +withLock(key, fn, options) Promise~T~
  }

  class JobRegistryService {
    -Map jobs
    +register(spec) RegisteredScheduledJobSpec
    +get(name) RegisteredScheduledJobSpec | undefined
    +list() AdminJobItem[]
  }

  class JobRunnerService {
    +execute(spec, options) Promise~JobExecutionResult~
  }

  class AdminJobsController {
    +list()
    +trigger(admin)
  }

  AdminJobItem <|-- RegisteredScheduledJobSpec : 扩展
  LockStore <|.. RedisLockStore : 实现并注册到 LocksStorage
  Locks --> LockStore : 读写与自动续租
  JobRegistryService o-- RegisteredScheduledJobSpec : 持有
  JobRunnerService --> Locks : withLock 互斥执行
  JobRunnerService ..> RegisteredScheduledJobSpec : 执行
  JobRunnerService ..> JobExecutionOptions : 接收
  AdminJobsController --> JobRegistryService : 查表校验
  AdminJobsController --> JobRunnerService : 触发执行
```

### 2. 核心类型与 SSOT 归属

| 模型 / 类型                      | 唯一真源（SSOT）                    | 核心字段与语义                                                                                                                |
| -------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `AdminJobItem`                   | `packages/contracts/src/admin/jobs` | 任务元数据：`name`、`ttlSec`、`allowManualTrigger`；`JobRegistryService.list()` 与 `GET /admin/jobs` 直接复用                 |
| `AdminJobSkipReason`             | `packages/contracts/src/admin/jobs` | 跳过原因联合枚举：`'locked' \| 'lock_error' \| 'shutting_down'`；契约与 `JobRunnerService` 共享单一定义                       |
| `AdminJobResultSummary`          | `packages/contracts/src/admin/jobs` | 轻量可序列化统计摘要：`Record<string, string \| number \| boolean>`                                                           |
| `AdminJobTriggerOutput`          | `packages/contracts/src/admin/jobs` | 按 `status` 判别联合：`completed` 含 `result`，`skipped` 含 `reason`                                                          |
| `RegisteredScheduledJobSpec<T>`  | `apps/api/src/infra/scheduler/`     | 扩展 `AdminJobItem` 并附带 `run(runAt)`；由 `JobRegistryService.register()` 一次性归一化默认 `ttlSec` 与 `allowManualTrigger` |
| `JobExecutionOptions` / `Result` | `apps/api/src/infra/scheduler/`     | 执行上下文（`trigger`、`runAt`、`operatorId?`）与四态结果（`disabled` / `skipped` / `completed` / `failed`）                  |

### 3. 新增 Service 与 Controller 职能

| 组件                  | 所属模块           | 职能边界                                                                                                                             | 不负责的内容                                      |
| --------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------- |
| `RedisModule`         | `infra/redis/`     | 创建并导出唯一 `REDIS_CLIENT`（`ioredis`），在 `OnApplicationShutdown` 优雅关闭（非 `ready` 直接 `disconnect`，`ready` 限时 `quit`） | 不包含锁、缓存或任何业务逻辑                      |
| `LockModule`          | `infra/lock/`      | 导入导出 `@nestjs/locks` 的 `LocksModule.forRoot()`；当 `REDIS_CLIENT` 存在时注册 `RedisLockStore`                                   | 不自造内存锁或模板包装，不感知定时任务语义        |
| `RedisLockStore`      | `infra/lock/`      | 实现 `@nestjs/locks` `LockStore` 接口：基于 `{locks}` Hash Tag 的原子 Lua `acquire` / `renew` / `release`                            | 不管续租调度或停机释放（由 `@nestjs/locks` 托管） |
| `JobRegistryService`  | `infra/scheduler/` | 维护任务花名册：启动期注册（重名 Fail-Fast、正整数 TTL 校验与默认值归一化）、按名查询与排序枚举                                      | 不执行任务、不做鉴权与加锁                        |
| `JobRunnerService`    | `infra/scheduler/` | 顶层执行器：处理 `cron.enabled`、OTel Span、委托 `Locks.withLock` 互斥与续租、完整审计日志、`OnModuleDestroy` 排空                   | 不包含具体业务规则、不负责 Cron 周期声明          |
| `AdminJobsController` | `modules/jobs/`    | 管理端 oRPC 入口（JWT 鉴权）：校验 `runAt` 与 `allowManualTrigger`，委托 `JobRunnerService`                                          | 不直接 `import` `src/jobs/*`，不写业务逻辑        |

## 四、核心交互流程（执行器 + `@nestjs/locks` + 日志）

无论由 `@Cron` 还是管理端 API 触发，统一收口到 `JobRunnerService.execute(spec, options)`：

```mermaid
sequenceDiagram
  actor Caller as Cron / AdminJobsController
  participant Runner as JobRunnerService
  participant Locks as @nestjs/locks (Locks + RedisLockStore)
  participant Svc as 业务 Service
  participant Obs as AppLogger + OTel

  Caller->>Runner: execute(spec, { trigger, runAt, operatorId? })

  alt trigger === 'cron' 且 !config.cron.enabled
    Runner-->>Caller: { status: 'disabled' }
  else 服务正在停机 (shuttingDown)
    Runner->>Obs: info(job.skipped_shutting_down, baseMeta)
    Runner-->>Caller: { status: 'skipped', reason: 'shutting_down' }
  else 允许执行
    Runner->>Obs: 开启 OTel Span (job.<name>) + 生成 runId
    Runner->>Locks: withLock("job:<name>", fn, { ttl: ttlSec * 1000 })

    alt 抢锁失败 (LockNotAcquiredError)
      Locks--xRunner: LockNotAcquiredError (taken / shutdown)
      Runner->>Obs: info(job.skipped_locked / job.skipped_shutting_down, baseMeta)
      Runner-->>Caller: { status: 'skipped', reason: 'locked' | 'shutting_down' }
    else 存储故障 / 超时 (Fail-Closed)
      Locks--xRunner: Error / LockStoreTimeoutError
      Runner->>Obs: error(job.lock_error, baseMeta + error)
      Runner-->>Caller: { status: 'skipped', reason: 'lock_error' }
    else 抢锁成功（持锁期间每 ttl/3 自动续租）
      Locks-->>Runner: lock (fencingToken, signal)
      Runner->>Obs: info(job.started, { ...baseMeta, lock_fence })
      Runner->>Svc: spec.run(runAt)

      alt 执行成功
        Svc-->>Runner: result (AdminJobResultSummary)
        Runner->>Obs: info(job.completed, { ...baseMeta, lock_fence, duration_ms, result })
      else 执行异常
        Svc--xRunner: error
        Runner->>Obs: error(job.failed, { ...baseMeta, lock_fence, duration_ms, error })
        Note over Runner: cron 吞错保活；manual 继续抛出给 API
      end

      Note over Locks: finally 内由 @nestjs/locks 原子 Lua 校验 owner 释放锁（失败记错并依赖 TTL 兜底）
      Runner->>Obs: 结束 OTel Span
      Runner-->>Caller: { status: 'completed', runId, runAt, durationMs, result }
    end
  end
```

## 五、Redis 分布式锁防并发、续租与停机顺序

多实例部署时，两个副本在同一秒触发 `@Cron` 或管理员手动触发时，锁机制由 `@nestjs/locks` + `RedisLockStore` 协同保障：

```mermaid
sequenceDiagram
  participant A as 实例 A (owner=uuidA)
  participant R as Redis
  participant B as 实例 B (owner=uuidB)

  par 整点同时触发
    A->>R: EVAL acquire.lua [prefix:{locks}:key:job:x, prefix:{locks}:fencing-token] [uuidA, 30000]
  and
    B->>R: EVAL acquire.lua [prefix:{locks}:key:job:x, prefix:{locks}:fencing-token] [uuidB, 30000]
  end

  R-->>A: fencingToken=1 (抢锁成功，每 ttl/3 自动 PEXPIRE 续租)
  R-->>B: 0 (抢锁失败 -> LockNotAcquiredError -> job.skipped_locked)

  Note over A,R: 任务结束由 @nestjs/locks 触发 Lua 释放：仅当 GET == uuidA 时 DEL
  A->>R: EVAL release.lua [prefix:{locks}:key:job:x] [uuidA]
  R-->>A: 1 (释放成功)
```

### 关键 Redis 原语与生产运维要求

| 操作       | 实现方式                                                                                                                | 关键保障                                                                      |
| ---------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| 锁 Key     | `${prefix}:{locks}:key:${key}`，计数器 `${prefix}:{locks}:fencing-token`                                                | 统一 Hash Tag `{locks}` 确保单机与 Redis Cluster 同槽执行 Lua，无 `CROSSSLOT` |
| 原子加锁   | Lua：`SET KEYS[1] ARGV[1] NX PX ARGV[2]` 成功后 `INCR KEYS[2]` 返回单调 token                                           | 毫秒精度、天然支持 >32 位长 TTL，生成递增 `fencingToken`                      |
| 自动续租   | `@nestjs/locks` 每 `ttl / 3` 调 Lua：`GET == owner` 才 `PEXPIRE`（默认 30s）                                            | 长耗时任务自动续期避免超时双跑；崩溃或分区后 30s 内自动失效移交               |
| 安全释放   | Lua：`if GET(K1) == ARGV[1] then DEL(K1) else 0 end`                                                                    | 严禁裸调 `DEL`，防止极端停顿后误删新持锁者                                    |
| 生产持久化 | 生产 Redis 需开启 AOF/RDB 持久化并配置 `maxmemory-policy noeviction`                                                    | 防止 `fencingToken` 归零或内存驱逐导致锁丢失                                  |
| 优雅停机   | `JobRunnerService.onModuleDestroy` → `Locks.beforeApplicationShutdown` → `DbModule`/`RedisModule.onApplicationShutdown` | 严格匹配 NestJS 三阶段停机顺序，确保排空期间 DB 与 Redis 连接均存活           |
| 测试隔离   | 未配 `REDIS_URL` 时 `@nestjs/locks` 自动使用 `InMemoryLockStore`；集成测跑 `lockStoreContract`                          | PGlite 单测零外部依赖；真实 Redis 集成测用官方并发契约套件全覆盖              |

## 六、接口契约与代码范式

### 1. 手动触发与列表 API（管理端 JWT 鉴权）

- **列表端点**：`GET /admin/jobs`（返回 `AdminJobItem[]`：已注册任务名、锁租约 TTL 秒数与 `allowManualTrigger` 状态）
- **触发端点**：`POST /admin/jobs/{name}/trigger`（契约归口 `packages/contracts/src/admin/jobs.ts`）
- **入参**：可选 JSON 请求体 `{ runAt?: string }`（支持空请求体，缺省为服务端当前时间；`runAt` 复用契约真源 `IsoDateTimeSchema`，须为严格 UTC ISO 8601 字符串，以 `Z` 结尾）
- **出参**：按 `status` 判别联合的 `AdminJobTriggerOutput`：
  - `completed`：`{ jobName, runId, runAt, durationMs, status: 'completed', result }`
  - `skipped`：`{ jobName, runId, runAt, durationMs, status: 'skipped', reason }`
- **审计与异常**：所有执行与跳过日志（`job.started` / `job.completed` / `job.failed` / `job.skipped_*` / `job.lock_error`）均记录 `job_name`、`run_id`、`trigger`、`run_at` 与手动触发时的 `operator_id`，获锁后的 `job.started` / `job.completed` / `job.failed` 同时记录单调递增隔离序号 `lock_fence`（避开日志脱敏器的 `token` 敏感键规则）；任务不存在或 `allowManualTrigger !== true` 返回 `404 NOT_FOUND`；`runAt` 非法返回 `400 BAD_REQUEST`。

### 2. 运行时配置、优雅停机与 `/readyz` 边界

- **环境变量**：
  - `REDIS_URL`：**生产环境（`NODE_ENV=production`）无条件必填**（与 `@nestjs/locks` 生产启动守卫一致，避免非 Cron 副本收到手动触发时退化为进程内内存锁）；非生产环境可选，缺省时 `@nestjs/locks` 自动使用进程内 `InMemoryLockStore`；
  - `REDIS_KEY_PREFIX`（默认 `moelian`）；
  - 本地 `compose.yaml` 提供 `redis:7-alpine`（默认宿主机端口 `56379`，可通过 `MOELIAN_REDIS_PORT` 覆写）；
  - 日志脱敏器（`log-sanitizer.ts`）同步覆盖 `redis://` 与 `rediss://` 凭据和查询参数脱敏，并规范序列化 `Date` 为 ISO 字符串。
- **优雅停机**：`JobRunnerService` 在 `onModuleDestroy` 拒绝新任务并等待运行中任务收尾（上限 20s）；`@nestjs/locks` 在 `beforeApplicationShutdown` 兜底释放剩余锁；`DbModule` 与 `RedisModule` 在 `onApplicationShutdown` 才断开数据库连接池与 Redis 连接（非 `ready` 连接直接 `disconnect()`，`ready` 连接限时 2s `quit()` 超时回退 `disconnect()`，避免 Redis 断线时挂起停机）。
- **`/readyz` 边界**：就绪探针继续以 PostgreSQL 为主判定，Redis 异常仅记录脱敏告警并按 Fail-Closed 跳过定时任务，避免 Redis 瞬时抖动摘除全部 API 节点。

### 3. Scheduler 标准写法

```ts
@Injectable()
export class WorkMetricsScheduler implements OnModuleInit {
  private spec!: RegisteredScheduledJobSpec<WorkMetricsHourlyJobResult>;

  constructor(
    private readonly jobRunner: JobRunnerService,
    private readonly jobRegistry: JobRegistryService,
    private readonly metricsService: AnalyticsMetricsService,
  ) {}

  onModuleInit(): void {
    this.spec = this.jobRegistry.register({
      name: WORK_METRICS_HOURLY_JOB,
      allowManualTrigger: true,
      run: async (runAt) => {
        const result = await this.metricsService.refreshHourlyMetrics(runAt);
        return {
          statHour: result.statHour.toISOString(),
          workCount: result.workCount,
        };
      },
    });
  }

  @Cron('0 5 * * * *', { name: WORK_METRICS_HOURLY_JOB, timeZone: SITE_TIME_ZONE })
  handleHourlyMetrics(): Promise<JobExecutionResult<WorkMetricsHourlyJobResult>> {
    return this.jobRunner.execute(this.spec, { trigger: 'cron', runAt: new Date() });
  }
}
```

## 七、现有任务迁移与验证清单

### 现有任务迁移对照

| 任务名                          | 原 Scheduler           | 目标 Service 方法                                     | `runAt` 确定性窗口                                                  |
| ------------------------------- | ---------------------- | ----------------------------------------------------- | ------------------------------------------------------------------- |
| `cleanup.expired_resources`     | `CleanupScheduler`     | `ResourcesService.cleanExpiredResources(runAt)`       | `updated_at < runAt - 30m`（逐条以 `max(now, runAt)` 写入抢占租期） |
| `cleanup.expired_sessions`      | `CleanupScheduler`     | `SessionsService.cleanExpired(runAt)`                 | `expires_at` / `revoked_at < runAt - 7d`                            |
| `cleanup.expired_user_sessions` | `CleanupScheduler`     | `UserSessionsService.cleanExpired(runAt)`             | `expires_at` / `revoked_at < runAt - 7d`                            |
| `work-metrics.hourly`           | `WorkMetricsScheduler` | `AnalyticsMetricsService.refreshHourlyMetrics(runAt)` | `floorToHour(runAt) - 1h` 整点小时（联动修补跨小时延迟完读桶）      |
| `work-metrics.daily`            | `WorkMetricsScheduler` | `AnalyticsMetricsService.refreshDailyMetrics(runAt)`  | `runAt` 前一站点自然日 `[00:00, 24:00)`（自动补齐缺失整点小时桶）   |
| `work-metrics.weekly`           | `WorkMetricsScheduler` | `AnalyticsMetricsService.refreshWeeklyMetrics(runAt)` | `runAt` 前一站点自然周（周一 `00:00` 起 7 天，自动补齐缺失自然日）  |

### 落地验证与架构门禁

| 验证层             | 检查项                                                                                                                                                                                                               |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **静态架构门禁**   | `src/jobs/` 外禁止 `@Cron`；`*.scheduler.ts` 禁止直连 `observability` / `config` / `lock` / `redis` / `@nestjs/locks` / `ioredis`；`infra/scheduler/` 零 DB 与 Redis（含 `ioredis`）直接依赖；`infra/*` 零业务层依赖 |
| **锁契约单测**     | 基于 `@nestjs/locks/testing` `lockStoreContract({ concurrent: true })` 覆盖 `RedisLockStore` 互斥、续租、过期接管、fencing token 单调递增、`{locks}` Hash Tag 与非法 TTL 校验                                        |
| **执行器与注册表** | 覆盖 `cron.enabled`（Cron 跳过 / Manual 放行）、共享锁互斥、Fail-Closed 错误跳过、`onModuleDestroy` 优雅排空、全路径审计字段（含 `operator_id`）、重名 Fail-Fast 与非法 TTL 校验                                     |
| **业务幂等单测**   | 每个定时 Service 入口均断言**同 `runAt` 连续调用两次**结果与 DB 状态一致，覆盖历史 `runAt` 边界（含资源清理 COS 失败抢占退避验证）                                                                                   |
| **全量 E2E 验收**  | 覆盖 `GET /admin/jobs`、`POST /admin/jobs/{name}/trigger` 空请求体与指定 `runAt`、非法 `runAt` 返回 400、不存在任务返回 404                                                                                          |
| **Redis 集成测**   | `apps/api/tests/integration/redis-locks.spec.ts`（配置 `API_TEST_REDIS_URL` 时启用）：8 连接轮询连接池（`PooledRedisLockStore`）跨连接对真实 Redis 执行官方 `lockStoreContract({ concurrent: true })`                |
