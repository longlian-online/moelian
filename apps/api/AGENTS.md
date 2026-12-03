# apps/api/AGENTS.md

本文件覆盖根 `AGENTS.md` 中旧 Nitro 服务端约定，适用于独立后端服务 `@moelian/api`（NestJS 12 + `@nestjs/platform-node` + `@orpc/nest` v2）。

## 响应协议与契约直出

- 业务接口响应体严格按 `@moelian/contracts` 的 `.output(...)` 直出业务载荷，配合标准 HTTP 状态码（`200` / `201` / `204` vs `4xx` / `5xx`）与追踪响应头（`X-Request-Id`、`X-Trace-Id`）。
- 不引入全局 `TransformInterceptor` 对响应体做 `{ code, message, data }` 二次包壳，避免破坏 oRPC 端到端类型推导、OpenAPI 3.1 文档一致性与 `204 No Content` 语义；成功提示文案归前端 UI，后端只在失败时提供语义错误 `code` 与默认中文 `message`。
- 基础设施探针不混入业务异常滤网：`/healthz` 返回轻量状态对象，`/readyz` 直接通过 `HttpAdapterHost.httpAdapter.reply` 返回数据库就绪状态 JSON（`HttpStatus.OK` / `HttpStatus.SERVICE_UNAVAILABLE`）。

## 错误处理单一真源（`src/infra/errors/`）

- **唯一抛错入口**：无论在 oRPC 路由内（业务 Service）还是路由外（Middleware、Guard、参数装饰器、Controller），所有预期内 4xx 业务/鉴权/校验错误一律 `throw new AppError(code, message?, options?)`（`src/infra/errors/app-error.ts`）；预期外系统与基础设施故障一律保留原生 `Error`。`AppErrorCode` 仅包含契约建模的 4xx 错误码（排除 `INTERNAL_SERVER_ERROR`），从编译期杜绝借 `AppError` 绕过 5xx 脱敏。`AppError` 保持零 `@orpc/*` 依赖，不按业务模块拆分 Error 子类，也不在中间件或守卫内自建局部异常类或工厂。
- **唯一处理出口**：`ErrorHandlerService`（`src/infra/errors/error-handler.ts`）统一负责异常归类（纯函数 `normalizeForOrpc` / `classifyHttpError`）、全路径 5xx 脱敏（含未定义 5xx `ORPCError` 与绕过 `clientInterceptors` 的 5xx `ORPCHttpException`）、可观测性记账（`requestContext.errorObserved` 幂等防重）与线协议编码：
  - oRPC 路由内：`AppOrpcModule.clientInterceptors` 只做薄桥接 `throw errorHandler.translateForOrpc(error)`，保留 oRPC 内部的 `reconcileORPCError` 契约对账与 OpenAPI 编码；
  - oRPC 路由外：`GlobalExceptionFilter` 统一经 `resolveOrpcHttpException`（透传已建模 4xx、脱敏 5xx 并补齐遥测）或 `resolveHttpError` 写回；
  - 流式前置校验：`BoundedJsonMiddleware` 从 `contract` 的 OpenAPI 元数据派生受限路由表，并通过 `writeNodeErrorResponse` 写回（HTTP/1.1 下 `413` / `415` 附带 `Connection: close`）。
- **上游协议与遥测红线**：
  - 所有错误 JSON 必须复用 `ORPCErrorJSON` 且仅含 `{ defined, code, message, data? }` 四个键，严禁附加 `status` 等额外字段（`@orpc/client` 的 `isORPCErrorJson()` 执行严格键白名单校验，多键会退化为 `MalformedResponseError`）。
  - 全站 `defined` 语义统一：仅契约建模的预期 4xx（`AppError` / 已对账 `ORPCError`）为 `defined: true`；所有 5xx 系统故障与未匹配路由 404/405 等框架 `HttpException` 均为 `defined: false`。`observeError` 仅对 `defined: true` 或 5xx 写入 `requestContext.errorCode`，确保 `TelemetryInterceptor` 准确区分 `business_rejection` 与 `client_error`。
  - `@orpc/server` 导出的 `DEFAULT_ERROR_STATUS` 实际值为 `400`（非 `500`）；判定 5xx / 4xx 阈值与兜底状态码统一引用契约真源 `ERROR_STATUS_MAP.INTERNAL_SERVER_ERROR`（`500`）与 `ERROR_STATUS_MAP.BAD_REQUEST`（`400`）。

## 数据访问分层与 Prisma 真源纪律

- **按查询复杂度决定是否抽离 Repository（深模块原则）**：Prisma 7 本身已是强类型通用仓储。全部 10 个业务域的常规 CRUD、软删除读写、简单联表与事务编排均由 `Service` 直接注入 `DB_CLIENT` 调用 Prisma，不为薄转发新建 `Repository`（跨模块复用的 `FOR UPDATE` 行锁下沉到 `src/infra/db/row-locks.ts`）。仅当模块承载重原生 CTE / 分区表聚合或多维动态筛选分段排序时（当前仅 `analytics` 与 `works`），才独立抽离纯深度查询 `*.repository.ts`，且仓储内不混入单行 CRUD 透传。
- **跨模块读写边界**：每张活跃主表保持严格单一模块**写**归属（跨模块原子写入必须经由归属 `Service` 的 `*InTx` 方法）；跨模块只读优先复用归属 `Service` 的领域查询方法（复用业务谓词），对于轻量存在性/字段查询、行锁或会触发循环依赖的只读场景，允许在 `Service` / `Repository` 内直接通过 `DB_CLIENT` / `tx` 只读访问，不为规避直读而堆叠一对一透传壳方法。
- **Prisma 与契约类型单一真源**：禁止手抄 Prisma 表字段或契约字段作为中间输入/输出 `interface`。带 `include` / `select` 的查询对象声明为 `satisfies Prisma.XxxInclude / XxxSelect` 并通过 `Prisma.XxxGetPayload` 派生返回类型；数据库 `snake_case` 写入参通过 `Readonly<Pick<Model, ...>>` 投影（`Json` 列覆写为 `Prisma.InputJsonValue`），避免裸露 `Prisma.*CreateInput` 破坏禁写与必填边界；查询入参与原生 SQL 行类型直接复用或派生自 `@moelian/contracts` 导出类型。
- **Prisma 动态条件与局部更新写法**：`tsconfig.base.json` 未启用 `exactOptionalPropertyTypes`，Prisma 7 原生约定 `undefined` 忽略该字段、`null` 对应 `IS NULL` / `SET NULL`。`where` 与 `update.data` 中的可选标量直接赋 `undefined` 透传，禁止逐字段写 `...(x !== undefined ? { x } : {})` 或引入通用对象过滤库；模糊匹配与排除条件统一复用 `@moelian/db` 导出的 `containsFilter` / `notFilter`（避免 `{ contains: undefined }` 空过滤对象及无意义 `LIKE '%%'`）；含跨字段组合逻辑的筛选（如 `works.repository.ts` 的 `buildAdminWhere`）抽同文件纯函数，平铺字段声明式写、组合分支用 `if` 补充。
- **站点时区单一真源与 DB UTC 会话**：业务层、原生 SQL（`AT TIME ZONE ${SITE_TIME_ZONE}`）与 Cron 调度禁止硬编码 `'Asia/Shanghai'` 或手算东八区偏移，统一从 `@moelian/contracts/common` 引用 `SITE_TIME_ZONE` 与 `siteDayRange`；`@moelian/db` 的 `createPrismaClient` 默认注入 `-c timezone=UTC`，保持连接会话与 Prisma UTC 语义一致。
- **真实库行为测试优先**：全部 10 个业务模块的单元测试与全量契约 E2E 测试统一使用 `tests/helpers/pglite-db.ts`（`createPgliteTestDb`，基于真实 Prisma 7 客户端 + PGlite 内存 PostgreSQL 回放全量迁移）验证 SQL、CTE、窗口函数、约束与事务行为，仅 mock 外部基础设施（如 `CosService`），禁止在测试中 mock `prisma.*` 链式方法或构造伪造 DB 对象；涉及真实 PG 多连接锁竞争的并发场景保留 PG 17 集成测试。

## 运行时与模块边界

- 本包为 Node 26 纯 ESM，进程入口 `src/main.ts` 使用顶层 `try { await bootstrap(); } catch`（遵守 `unicorn/prefer-top-level-await`），不写 `bootstrap().catch(...)`。
- `@orpc/*` 精确锁死 `2.0.0-beta.53`，`ORPCModule` 必须注入 `errorStatusMap: ERROR_STATUS_MAP`。
- `src/modules/` 按业务聚合平级拆分，模块仅导出 `Service`（绝不导出 `Repository`），跨模块依赖保持无环 DAG。
