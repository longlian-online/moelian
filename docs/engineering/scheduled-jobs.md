# 定时任务架构规范与顶层封装设计

本文档定义 `@moelian/api` 后台定时任务的开发约束、基于 Redis 的分布式锁机制、顶层执行器封装与手动触发接口设计。

## 一、设计总览与四项约束

| 约束维度           | 核心规则                                                                  | 目标                         |
| ------------------ | ------------------------------------------------------------------------- | ---------------------------- |
| **Scheduler 薄壳** | `*.scheduler.ts` 只声明 `@Cron`、注册任务并委托 `JobRunnerService`        | 零业务逻辑、零重复开关与日志 |
| **固定时间入参**   | 供定时任务调用的 `Service` 方法统一签名 `(runAt: Date) => Promise<T>`     | 禁止隐式读当前时间，支持回放 |
| **强幂等性**       | 相同 `runAt` 连续执行 N 次，最终持久化结果与首次执行完全等价              | 重试、补跑、并发故障恢复安全 |
| **可控调试入口**   | 默认 `allowManualTrigger: false`；显式开放的任务支持传自定义 `runAt` 触发 | 方便联调与回归测试，生产可控 |

### 时间派生与幂等分类

```mermaid
flowchart LR
  RunAt["统一入参 runAt: Date"] --> W1["聚合 / 快照类 (如小时热度汇总)"]
  RunAt --> W2["清理 / 删除类 (如过期资源、会话)"]
  RunAt --> W3["状态流转 / 通知类 (后续扩展场景)"]

  W1 --> P1["单事务 DELETE + INSERT / UPSERT (按确定性时间窗口全量覆盖)"]
  W2 --> P2["基于 runAt 计算确定性 cutoff (外部副作用先抢占再删除)"]
  W3 --> P3["唯一幂等键或条件更新 (WHERE status = Pending)"]
```

## 二、分层依赖架构（无环 DAG）

严格遵循 `apps/api/AGENTS.md` 单向依赖边界：`src/jobs → src/modules → src/infra`。`modules/jobs` 通过 `infra/scheduler` 的注册表解耦，**绝不反向导入 `src/jobs/*`**。

```mermaid
flowchart TB
  subgraph Jobs["src/jobs/* (定时调度层)"]
    CS["CleanupScheduler (cleanup.expired_resources / sessions)"]
    WS["WorkMetricsScheduler (work-metrics.hourly)"]
  end

  subgraph Modules["src/modules/* (业务领域层)"]
    AJC["AdminJobsController (POST /api/admin/jobs/:name/trigger)"]
    RS["ResourcesService.cleanExpiredResources(runAt)"]
    SS["SessionsService.cleanExpired(runAt)"]
    AS["AnalyticsMetricsService.refreshHourlyMetrics(runAt)"]
  end

  subgraph InfraScheduler["src/infra/scheduler (@Global 调度底座)"]
    REG["JobRegistryService (Map: name -> spec)"]
    RUN["JobRunnerService (开关 / 编排 / 日志 / OTel)"]
  end

  subgraph InfraLock["src/infra/lock (@Global 通用分布式锁底座)"]
    LOCK_IF["DistributedLockService (抽象契约 / withLock)"]
    REDIS_LOCK["RedisLockService (固定 TTL 加锁 + Lua 安全释放)"]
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

  RUN --> LOCK_IF
  RUN --> OBS
  RUN --> CFG
  REDIS_LOCK -. "实现 / DI 绑定" .-> LOCK_IF
  REDIS_LOCK --> REDIS
  RS -. "其他业务按需复用" .-> LOCK_IF
```

### 目录槽位规划

```text
apps/api/src/
├── infra/
│   ├── redis/                              # @Global() 纯 Redis 连接底座
│   │   ├── redis.module.ts                 # 客户端生命周期与优雅关闭
│   │   └── redis.tokens.ts                 # REDIS_CLIENT
│   ├── lock/                               # @Global() 通用分布式锁底座（scheduler 与业务模块共用）
│   │   ├── lock.module.ts                  # 绑定 DistributedLockService 并导出
│   │   ├── distributed-lock.service.ts     # 抽象锁契约与 withLock 辅助（单测可换内存实现）
│   │   └── redis-lock.service.ts           # 基于 REDIS_CLIENT 的固定 TTL 加锁与 Lua 释放
│   └── scheduler/                          # @Global() 定时任务底座（零 Redis 耦合）
│       ├── scheduler.module.ts
│       ├── job-runner.service.ts           # 顶层执行器（依赖 DistributedLockService）
│       └── job-registry.service.ts         # 任务注册表
├── modules/
│   └── jobs/                               # 管理端手动触发入口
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
  R_RUN -->|"返回状态 / 耗时 / 结果"| R_API
```

## 三、核心模型与 Service 职能

### 1. 类与模型关系

```mermaid
classDiagram
  class ScheduledJobSpec {
    +string name
    +number ttlSec
    +boolean allowManualTrigger
    +run(runAt: Date) Promise
  }

  class JobExecutionOptions {
    +trigger: cron | manual
    +Date runAt
  }

  class LockHandle {
    +string key
    +string ownerId
    +release() Promise~boolean~
  }

  class DistributedLockService {
    <<abstract>>
    +tryAcquire(key, ttlSec, ownerId) Promise~LockHandle | null~
    +release(key, ownerId) Promise~boolean~
    +withLock(options, fn) Promise
  }

  class RedisLockService {
    +tryAcquire(key, ttlSec, ownerId) Promise~LockHandle | null~
    +release(key, ownerId) Promise~boolean~
  }

  class JobRegistryService {
    -Map jobs
    +register(spec) void
    +get(name) ScheduledJobSpec
    +list() ScheduledJobSpec[]
  }

  class JobRunnerService {
    +execute(spec, options) Promise
  }

  class AdminJobsController {
    +trigger(params, body) Promise
  }

  DistributedLockService <|-- RedisLockService : 实现
  DistributedLockService ..> LockHandle : 返回
  JobRegistryService o-- ScheduledJobSpec : 持有
  JobRunnerService --> DistributedLockService : 申请/释放锁
  JobRunnerService ..> ScheduledJobSpec : 执行
  JobRunnerService ..> JobExecutionOptions : 接收
  AdminJobsController --> JobRegistryService : 查表校验
  AdminJobsController --> JobRunnerService : 触发执行
```

### 2. 新增实体与类型模型

| 模型 / 类型                   | 所属目录           | 核心字段与语义                                                                                                 |
| ----------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------- |
| `ScheduledJobSpec<TResult>`   | `infra/scheduler/` | 定时任务声明实体：`name`（全局唯一）、`ttlSec?`（锁 TTL）、`allowManualTrigger?`、`run(runAt)`                 |
| `JobExecutionOptions`         | `infra/scheduler/` | 单次执行上下文：`trigger: 'cron' \| 'manual'`、`runAt: Date`                                                   |
| `JobExecutionResult<TResult>` | `infra/scheduler/` | 统一执行结果联合类型：`disabled` / `skipped`（含 `reason`）/ `completed`（含 `runId`、`durationMs`、`result`） |
| `LockAcquireOptions`          | `infra/lock/`      | 锁申请参数：`key`（业务命名空间键）、`ttlSec`（固定过期秒数）、`ownerId?`（缺省自动生成 UUIDv7）               |
| `LockHandle`                  | `infra/lock/`      | 持锁句柄：`key`、`ownerId`、`release()`，用于调用方在 `finally` 安全释放                                       |

### 3. 新增 Service 与 Controller 职能

| 组件                     | 所属模块           | 职能边界                                                                                    | 不负责的内容                               |
| ------------------------ | ------------------ | ------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `RedisModule`            | `infra/redis/`     | 创建并导出唯一 `REDIS_CLIENT`（`ioredis`），管理连接初始化与 `OnModuleDestroy` 优雅关闭     | 不包含锁、缓存或任何业务逻辑               |
| `DistributedLockService` | `infra/lock/`      | 通用分布式锁抽象契约与 `withLock` 模板方法，供 `scheduler` 与业务模块复用                   | 不绑定具体存储驱动（单测可替换为内存实现） |
| `RedisLockService`       | `infra/lock/`      | `DistributedLockService` 的 Redis 驱动：统一锁前缀、`SET NX EX` 固定加锁、Lua 归属校验释放  | 不做续租，不感知定时任务或业务语义         |
| `JobRegistryService`     | `infra/scheduler/` | 维护 `Map<string, ScheduledJobSpec>` 花名册：启动期注册（重名 Fail-Fast）、按名查询与枚举   | 不执行任务、不做鉴权与加锁                 |
| `JobRunnerService`       | `infra/scheduler/` | 定时任务顶层执行器：统一处理 `cron.enabled`、OTel Span、分布式锁互斥、开始/结束/异常日志    | 不包含具体业务规则、不负责 Cron 周期声明   |
| `AdminJobsController`    | `modules/jobs/`    | 管理端 oRPC 入口（JWT 鉴权）：校验 `runAt` 与 `allowManualTrigger`，委托 `JobRunnerService` | 不直接 `import` `src/jobs/*`，不写业务逻辑 |

## 四、核心交互流程（执行器 + 锁 + 日志）

无论由 `@Cron` 还是管理端 API 触发，统一收口到 `JobRunnerService.execute(spec, options)`：

```mermaid
sequenceDiagram
  actor Caller as Cron / AdminJobsController
  participant Runner as JobRunnerService
  participant Lock as DistributedLockService (infra/lock)
  participant Svc as 业务 Service
  participant Obs as AppLogger + OTel

  Caller->>Runner: execute(spec, { trigger, runAt })

  alt trigger === 'cron' 且 !config.cron.enabled
    Runner-->>Caller: { status: 'disabled' }
  else 允许执行
    Runner->>Obs: 开启 OTel Span (job.<name>) + 生成 runId
    Runner->>Lock: SET moelian:lock:job:<name> <runId> EX <ttlSec> NX

    alt 抢锁失败 (已被其他实例持有)
      Lock-->>Runner: false
      Runner->>Obs: info(job.skipped_locked)
      Runner-->>Caller: { status: 'skipped', reason: 'locked' }
    else Redis 故障 (Fail-Closed)
      Lock--xRunner: Error
      Runner->>Obs: error(job.lock_error)
      Runner-->>Caller: { status: 'skipped', reason: 'lock_error' }
    else 抢锁成功
      Lock-->>Runner: true
      Runner->>Obs: info(job.started, { job_name, run_id, trigger, run_at })
      Runner->>Svc: spec.run(runAt)

      alt 执行成功
        Svc-->>Runner: result
        Runner->>Obs: info(job.completed, { duration_ms, result })
      else 执行异常
        Svc--xRunner: error
        Runner->>Obs: error(job.failed, { duration_ms, error })
        Note over Runner: cron 吞错保活；manual 继续抛出给 API
      end

      Runner->>Lock: Lua 校验 ownerId 并 DEL (失败记 warn 依赖 TTL 兜底)
      Runner->>Obs: 结束 OTel Span
      Runner-->>Caller: { status: 'completed', runId, durationMs, result }
    end
  end
```

## 五、Redis 分布式锁防并发与防误删机制

多实例部署时，两个副本在同一秒触发 `@Cron`，锁机制保证**单次仅一实例执行**且**超时后绝不误删其他实例的新锁**：

```mermaid
sequenceDiagram
  participant A as 实例 A (runId=A1)
  participant R as Redis
  participant B as 实例 B (runId=B1)

  par 整点同时触发
    A->>R: SET lock:job:x A1 EX 300 NX
  and
    B->>R: SET lock:job:x B1 EX 300 NX
  end

  R-->>A: OK (抢锁成功)
  R-->>B: null (抢锁失败 -> 记录 job.skipped_locked 并退出)

  Note over A,R: 任务结束 Lua 释放：仅当 value == A1 时 DEL，杜绝误删新锁
  A->>R: EVAL release.lua [lock:job:x] [A1]
  R-->>A: 1 (释放成功)
```

### 关键 Redis 原语

| 操作     | 实现方式                                                            | 关键保障                                            |
| -------- | ------------------------------------------------------------------- | --------------------------------------------------- |
| 锁 Key   | 底座统一前缀 `moelian:lock:${key}`，调度层传 `job:${jobName}`       | 通用底座支持多业务命名空间，防串锁                  |
| 锁 Value | 单次执行唯一 `runId`（UUIDv7）                                      | 精确标识持锁归属                                    |
| 固定加锁 | `SET key runId EX ttlSec NX`（默认 `ttlSec = 300`，按任务可覆写）   | 单命令原子执行，避免加锁与设 TTL 分离死锁，不做续租 |
| 安全释放 | Lua：`if get(K1) == ARGV1 then del(K1) else 0 end`                  | 严禁裸调 `DEL`，防止极端超时后误删他人新锁          |
| 测试隔离 | 注入抽象 `DistributedLockService`（单测用内存锁，集成测真实 Redis） | 保持 PGlite 单测零外部依赖与毫秒级速度              |

## 六、接口契约与代码范式

### 1. 手动触发与列表 API（管理端 JWT 鉴权）

- **列表端点**：`GET /api/admin/jobs`（返回已注册任务名、锁 TTL 与 `allowManualTrigger` 状态）
- **触发端点**：`POST /api/admin/jobs/{name}/trigger`（契约归口 `packages/contracts/src/admin/`）
- **入参**：`{ runAt?: string }`（可选 ISO 8601 时间字符串，缺省为服务端当前时间）
- **出参**：`{ jobName, runId, runAt, status: 'completed' | 'skipped', durationMs, reason?, result? }`
- **审计与异常**：手动触发日志记录 `operator_id`；定时 Service 返回值须为轻量统计摘要；任务不存在或 `allowManualTrigger !== true` 返回 `404 NOT_FOUND`；`runAt` 非法返回 `400 BAD_REQUEST`。

### 2. 运行时配置、优雅停机与 `/readyz` 边界

- **环境变量**：`REDIS_URL`（非生产可选，未配置时自动回退至进程内 `InMemoryLockService`；生产环境启用 `CRON_ENABLED=true` 时强制必填）、`REDIS_KEY_PREFIX`（默认 `moelian`）；本地 `compose.yaml` 提供 `redis:7-alpine`（默认端口 `56379`）。
- **优雅停机**：`JobRunnerService` 实现 `BeforeApplicationShutdown`，停机时拒绝新任务并等待运行中任务收尾释放锁（上限 20s）。
- **`/readyz` 边界**：就绪探针继续以 PostgreSQL 为主判定，Redis 异常仅记录告警并按 Fail-Closed 跳过定时任务，避免 Redis 抖动摘除整个 API 节点。

### 3. Scheduler 标准写法

```ts
@Injectable()
export class WorkMetricsScheduler implements OnModuleInit {
  private readonly spec: ScheduledJobSpec<WorkHourlyMetricRefreshResult>;

  constructor(
    private readonly jobRunner: JobRunnerService,
    private readonly jobRegistry: JobRegistryService,
    private readonly metricsService: AnalyticsMetricsService,
  ) {
    this.spec = {
      name: 'work-metrics.hourly',
      allowManualTrigger: true,
      run: (runAt) => this.metricsService.refreshHourlyMetrics(runAt),
    };
  }

  onModuleInit(): void {
    this.jobRegistry.register(this.spec);
  }

  @Cron('0 5 * * * *', { name: 'work-metrics.hourly', timeZone: SITE_TIME_ZONE })
  async handleHourlyMetrics(): Promise<void> {
    await this.jobRunner.execute(this.spec, { trigger: 'cron', runAt: new Date() });
  }
}
```

## 七、现有任务迁移与验证清单

### 现有任务迁移对照

| 任务名                      | 原 Scheduler           | 目标 Service 方法                                     | `runAt` 确定性窗口                       |
| --------------------------- | ---------------------- | ----------------------------------------------------- | ---------------------------------------- |
| `cleanup.expired_resources` | `CleanupScheduler`     | `ResourcesService.cleanExpiredResources(runAt)`       | `updated_at < runAt - 30m`               |
| `cleanup.expired_sessions`  | `CleanupScheduler`     | `SessionsService.cleanExpired(runAt)`                 | `expires_at` / `revoked_at < runAt - 7d` |
| `work-metrics.hourly`       | `WorkMetricsScheduler` | `AnalyticsMetricsService.refreshHourlyMetrics(runAt)` | `floorToHour(runAt) - 1h` 整点小时       |

### 落地验证与架构门禁

| 验证层           | 检查项                                                                                                                                                                                |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **静态架构门禁** | `src/jobs/` 外禁止 `@Cron`；`*.scheduler.ts` 禁止直连 `AppLoggerService` / `AppConfigService`；`infra/scheduler/` 零 DB 与 Redis 直接依赖；`infra/lock/` 零 `modules/` / `jobs/` 依赖 |
| **执行器单测**   | 覆盖 `cron.enabled`（Cron 跳过 / Manual 放行）、抢锁成功与跳过、开始/结束/异常日志、锁释放                                                                                            |
| **注册表单测**   | 覆盖任务注册、启动期重名 Fail-Fast、`allowManualTrigger` 校验                                                                                                                         |
| **业务幂等单测** | 每个定时 Service 入口均断言**同 `runAt` 连续调用两次**结果与 DB 状态一致，覆盖历史 `runAt` 边界                                                                                       |
| **Redis 集成测** | 真实 Redis 多客户端并发抢锁互斥、TTL 过期自动释放、非持锁者释放被拒                                                                                                                   |
