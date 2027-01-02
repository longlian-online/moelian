# 后端服务契约（`@moelian/api`）

改动后端服务（NestJS 12 + `@nestjs/platform-node` + `@orpc/nest` v2 + Node 26 纯 ESM）模块、技术底座、接口实现、错误处理或数据访问前读本文件。

## 专题路由

- [analytics.md](../engineering/analytics.md) — 改动埋点接收、小时/日/周多粒度预聚合或管理端阅读统计查询之前
- [user-accounts.md](../engineering/user-accounts.md) — 改动读者账号、单 Cookie 会话、`infra/mail`、验证码风控或路由级 CORS 之前
- [scheduled-jobs.md](../engineering/scheduled-jobs.md) — 新增或修改定时任务、Redis 分布式锁或手动触发接口之前
- [app-configs.md](../engineering/app-configs.md) — 新增或复用通用动态 KV 配置（`AppConfigsModule` / `AppConfig` 表）之前
- [recommendation-system.md](../engineering/recommendation-system.md) — 改动双路推荐引擎、热度重算或归因埋点之前
- [observability.md](../engineering/observability.md) — 改动 Winston 日志、脱敏、请求追踪或 OTel 指标/链路之前
- [upload-and-storage.md](../engineering/upload-and-storage.md) — 改动对象存储驱动、`UploadStorageOrchestrator` 或章节上传事务之前
- [database.md](./database.md) — 修改 Prisma Schema、新建迁移或涉及分区表之前

## 四层单向架构与目录槽位

严格单向依赖流：`src/` 引导根 → `src/jobs/` 后台任务编排 → `src/modules/` 业务领域模块（目录级无环 DAG）→ `src/infra/` 纯技术底座（目录级无环 DAG）。所有下层均严禁反向依赖上层或引导文件（`instrumentation.ts`、`main.ts`、`app.module.ts`）。

- **目录与角色槽位白名单**（单测镜像至 `tests/unit/{infra,modules,jobs}/`）：
  - `src/` 顶层仅允许 3 个引导文件（`instrumentation.ts`、`main.ts`、`app.module.ts`）与 3 个目录（`infra/`、`modules/`、`jobs/`）。
  - `src/infra/<cap>/`：扁平横切技术底座；带 `@Injectable()` 且类名以 `Service` 结尾的文件必须以 `.service.ts` 结尾；中间件与拦截器分文件存放。
  - `src/modules/<domain>/`：按复数业务域平级拆分，默认保持顶层扁平，顶层仅允许 `<domain>.module.ts`、`*.service.ts`、`[public-|admin-]<domain>.controller.ts`、`<domain>.mapper.ts`、`<domain>.repository.ts`、`<domain>.constants.ts`、`*.helper.ts`。
  - `src/modules/<domain>/<sub-dir>/`（按需拆分的模块私有子目录）：当存在同一抽象的多种策略/渠道实现或内聚私有子职责（同族内部文件 ≥ 2 个或预留多实现扩展点）时，可按领域子概念拆入**最多 1 层** `kebab-case` 子目录（如 `channels/`），内部仅允许 `*.service.ts`、`*.helper.ts`、`*.constants.ts`；禁止按技术分层词（`services/`、`helpers/` 等）命名，禁止放入 `module` / `controller` / `repository` / `mapper`（需独立 `Controller`、`Module` 或对外暴露 `Service` 时应升格为顶层 `src/modules/<new-domain>/`）。
  - `src/jobs/<job>/`：扁平目录，仅允许 `<job>.module.ts`、`<job>.scheduler.ts`、`*.job.ts`；全局 `ScheduleModule.forRoot()` 统一注册在 `AppModule`；`*.scheduler.ts` 保持薄壳并委托 `JobRunnerService`。
- **`@Global()` 与底座纯度**：
  - 仅技术底座模块允许 `@Global()`（平台端点 `DocsModule`、`HealthModule`、`SystemModule` 及全部 `modules/`、`jobs/` 均禁止 `@Global()`，跨模块依赖显式写入 `imports`）。
  - 除 `src/infra/db/` 与 `src/infra/health/` 外，整个 `src/infra/` 禁止导入 `@moelian/db` 或 Prisma；`src/modules/` 与 `src/jobs/` 禁止直接读 `process.env`（统一注入 `AppConfigService`）；`*.constants.ts` 与 `*.helper.ts` 禁止 `@Injectable()`。
- **模块封装与层内流向**：
  - 跨模块及 `jobs/` 引用 `modules/<B>/*` 时，仅允许导入**模块顶层**的 `*.module.ts` 或 `*.service.ts`（严禁穿透导入私有子目录 `modules/<B>/<sub-dir>/*`），且 `*.module.ts` 的 `exports` 仅允许导出本模块顶层 `*Service`。
  - 业务 `*.controller.ts` 禁止跨模块导入、禁止导入 DB/存储/本模块 Repository/Mapper/私有子目录实现（统一经顶层 Service 编排），且禁止使用 `@Get/@Post/@Put/@Patch/@Delete` 等裸路由装饰器，必须全部经 oRPC `@Implement(...)` 覆盖 `@moelian/contracts`。
  - 模块内维持单向流：`Service → { Repository, Mapper }` 与 `Mapper → Repository(type)`；模块顶层与私有子目录跨目录引用统一走 `#modules/<domain>/...`，同目录内保持 `./`。

## 响应协议与错误处理单一真源（`src/infra/errors/`）

- **契约直出**：业务接口响应体直接按 `@moelian/contracts` 的 `.output(...)` 输出业务载荷，配合标准 HTTP 状态码与追踪头（`X-Request-Id`、`X-Trace-Id`）；不引入 `{ code, message, data }` `TransformInterceptor` 破坏 oRPC 端到端类型、OpenAPI 3.1 与 `204` 语义。基础设施端点（`/`、`/healthz`、`/readyz`）不混入业务异常滤网。
- **唯一抛错入口**：所有预期内 4xx 业务/鉴权/校验错误一律 `throw new AppError(code, message?, options?)`（`src/infra/errors/app-error.ts`）；预期外系统故障保持原生 `Error`。业务与任务层禁止导入 NestJS `*Exception` / `HttpException`、`ORPCError` 或 `ORPCHttpException`。`AppErrorCode` 编译期排除 `INTERNAL_SERVER_ERROR`，`AppError` 保持零 `@orpc/*` 依赖，不按模块拆分 Error 子类。
- **唯一处理出口**：`ErrorHandlerService`（`src/infra/errors/error-handler.service.ts`）统一负责异常归类（纯函数 `normalizeForOrpc` / `classifyHttpError`）、全路径 5xx 脱敏、可观测性记账（`requestContext.errorObserved` 幂等防重）与线协议写回，服务于三条路径：`AppOrpcModule.clientInterceptors`（oRPC 路由内）、`GlobalExceptionFilter`（路由外）与 `BoundedJsonMiddleware`（从契约 `bodyLimit` 元数据自动派生的流式 413/415 校验，HTTP/1.1 附 `Connection: close`）。
- **协议与遥测红线**：
  - 错误响应体严格复用 4 键 `ORPCErrorJSON`（`{ defined, code, message, data? }`），严禁附加 `status` 等额外键（`@orpc/client` 的 `isORPCErrorJson()` 执行严格键白名单，多键会退化为 `MalformedResponseError`）。
  - 仅契约建模的预期 4xx 为 `defined: true`；所有 5xx 与未匹配路由 404/405 等框架 `HttpException` 均为 `defined: false`。`observeError` 仅对 `defined: true` 或 5xx 写 `requestContext.errorCode`，避免污染 `business_rejection` 与 `client_error` 指标分桶。
  - `@orpc/server` 的 `DEFAULT_ERROR_STATUS` 实际为 `400`（非 `500`）；状态码阈值与兜底码统一引用 `ERROR_STATUS_MAP`。

## Prisma 数据访问与类型真源纪律

- **三车道选型与 Repository 抽离（深模块原则）**：按 `db.orm`（默认：CRUD、关联预加载、`aggregate`、`distinctOn`、`cursor`）→ `db.sql`（强类型多表 `innerJoin` / `outerLeftJoin`、别名表行锁 `forNoKeyUpdate({ of })`、表达式分组）→ `db.raw.sql`（仅用于 CTE `WITH`、窗口函数 `OVER`、聚合 `FILTER`、集合运算或 `pg_advisory_xact_lock`）三车道递进。常规读写与短小 `FOR NO KEY UPDATE` 行锁由 `Service` 直接注入 `DB_CLIENT` 调用，不为薄转发新建 `Repository`（跨模块行锁如 `ChaptersService.lockInTx` 随表归属暴露）；仅重原生 CTE、分区表聚合或多维动态筛选分段排序时（当前仅 `analytics`、`recommendations`、`works` 与 `user-shelf`），抽离纯深度查询 `*.repository.ts`。
- **表写归属与跨模块读写**：每张活跃主表保持单一模块**写**归属（`AdminRefreshSession` 与 `UserSession` 独属 `modules/sessions/`，`User` 独属 `modules/users/`，`UserShelfItem` 与 `UserReadingHistory` 独属 `modules/user-shelf/`，`AppConfig` 独属 `modules/app-configs/`，`RecommendationExclusion` 独属 `modules/recommendations/`；唯一多写例外为 `WorkTag` 由 `tags` 与 `works` 共同维护；跨模块原子写入经归属 `Service` 的 `*InTx` 方法）。跨模块只读优先复用归属 `Service`；轻量存在性查询、悲观读锁或防循环依赖场景允许在 `Service` / `Repository` 直接经 `DB_CLIENT` / `tx` 只读访问。
- **横切底座扩展**：邮件投递抽象位于 `src/infra/mail/`（`disabled` / `file` / `smtp`），读者会话守卫（`UserAuthGuard` + `UserSessionVerifierRegistry`）与分布式限流存储（`RedisThrottlerStorage`）位于 `src/infra/security/`；读者业务模块平级拆分为 `modules/{users,verification,user-auth,user-shelf}`。
- **类型、行锁、计数与枚举真源**：单源查询、fragment 或 `db.sql` plan 行类型经 `CollectionRowOf` / `ResultType` 自动推导；`Shape<Models.public_Xxx, ...>` 用于多源汇聚、`Mapper` 入参契约及内部写参投影（`Json` 列使用 `JsonValue`）；父表常规悲观行锁默认使用 `.forNoKeyUpdate()`（避免阻塞子表外键 `FOR KEY SHARE`），仅当事务依赖阻塞并发子表外键写入守卫删除/状态变更不变量（如 `TagsService.update`/`delete`、`UsersService.deleteAccount`）或唯一写操作改写 `UNIQUE` 索引键列（如 `UserAvatarService.updateAvatar`，避免中途锁升级）时显式使用 `.forUpdate()`；顶层计数使用原生 `.aggregate((a) => ({ count: a.count() }))`；可选等值过滤使用 `optionalFilters(...)` 与 `.with(...)`，软删过滤复用 `notDeleted`，模糊检索复用 `toContainsIlikePattern` / `escapeLikePattern`，原生 SQL 绑定复用 `pgDateParam` / `pgIntArrayParam` / `pgTextArrayParam` / `sqlFragment` / `joinSql`；跨端领域枚举（含 `ResourceStatus`）统一从 `@moelian/contracts/common` 导入（受 `tests/lint/enum-sync.spec.ts` 门禁保护），数据库私有枚举（`AnalyticsGranularity`、`RecommendationExclusionReason`）从 `db.nativeEnums.public.*` / `staticDb.nativeEnums.public.*` 读取。
- **站点时区真源**：业务层、原生 SQL（`AT TIME ZONE ${SITE_TIME_ZONE}`）与 Cron 统一从 `@moelian/contracts/common` 引用 `SITE_TIME_ZONE` 与 `siteDayRange`，禁止硬编码 `'Asia/Shanghai'`。

## 资源绑定与回收归属

资源生命周期由后台定时 GC 独占负责；业务代码只维护业务对象自身与其资源引用字段，删除业务对象或替换关联资源时无需、也不得自行承担资源回收逻辑。

- **业务对象必须显式持有资源引用**：任何使用对象存储资源的业务模型都必须声明指向 `Resource.id` 的资源引用外键字段（如 `cover_id`、`product_id`、`avatar_id`），多个资源位按槽位分列；禁止在业务表保存 `Resource.key`、公开 URL 或对象存储元数据副本，确保 GC 可枚举全部持有关系。
- **业务代码不删除、不解绑资源**：业务模块不得显式删除 `Resource` 记录、直接改写资源状态或清理租期、调用释放辅助方法将旧资源置回 `Pending`，也不得直接清理对象存储对象；资源回收只允许在后台定时 GC 任务内发生。删除业务对象时只处理业务对象自身（如软删除 `deleted_at`），无需顺带处理资源。
- **替换绑定只改业务外键**：业务对象需要替换绑定资源时，沿用既有核验/激活流程确认新资源可用后，直接改写业务对象的资源引用字段（不再需要该资源时置 `null`）；旧资源保持原样成为孤儿，统一由后台定时 GC 回收。
- **孤儿资源 GC**：GC 按有效（未软删除）业务对象的资源引用判定存活，回收无人引用的孤儿资源（清理对象存储并删除 `Resource` 记录）；当前 `cleanup.expired_resources` 仅清理超时 `Pending` 上传资源，孤儿资源 GC 待补充，过渡期存量的显式释放调用不得继续扩散到新代码。

## 可执行门禁与运行时约定

- **三道自动门禁**（随 `pnpm check` 与 `pnpm test` 执行）：`lint/boundaries.mts`（跨层导入边界）、`moelian/api-architecture`（模块封装、别名、装饰器与 `process.env` 禁令）、`tests/lint/api-architecture.spec.ts`（槽位白名单、目录级无环 DAG、`exports` 纯度、契约 100% `@Implement` 覆盖与表写归属矩阵）。
- **Node 原生 Subpath Imports**：跨目录与测试导入使用 `#infra/*`、`#jobs/*`、`#modules/*`，同目录内保持 `./`（根引导文件保持相对路径且不暴露别名）。
- **ESM 入口与 oRPC 锁定**：`src/main.ts` 使用顶层 `try { await bootstrap(); } catch`（遵守 `unicorn/prefer-top-level-await`）；`@orpc/*` 精确锁死 `2.0.0-beta.55`，`ORPCModule` 必须注入 `errorStatuses: ERROR_STATUS_MAP`。
- **运行时段约定**：站点业务时区（`Asia/Shanghai`）下，**21:00–次日 01:00 为阅读高峰期**，**凌晨 05:00 为全天流量最低时段**；清理类与重后台定时任务统一避开高峰期，优先安排在 `05:00` 附近执行。
