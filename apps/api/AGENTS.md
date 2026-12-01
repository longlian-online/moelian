# apps/api/AGENTS.md

本文件覆盖根 `AGENTS.md` 中旧 Nitro 服务端约定，适用于独立后端服务 `@moelian/api`（NestJS 12 + `@nestjs/platform-node` + `@orpc/nest` v2）。

## 响应协议与契约直出

- 业务接口响应体严格按 `@moelian/contracts` 的 `.output(...)` 直出业务载荷，配合标准 HTTP 状态码（`200` / `201` / `204` vs `4xx` / `5xx`）与追踪响应头（`X-Request-Id`、`X-Trace-Id`）。
- 不引入全局 `TransformInterceptor` 对响应体做 `{ code, message, data }` 二次包壳，避免破坏 oRPC 端到端类型推导、OpenAPI 3.1 文档一致性与 `204 No Content` 语义；成功提示文案归前端 UI，后端只在失败时提供语义错误 `code` 与默认中文 `message`。
- 基础设施探针（`/healthz`、`/readyz`）直接通过 `HttpAdapterHost.httpAdapter.reply` 返回探针状态 JSON（`200` / `503`），不混入业务异常滤网。

## 错误处理单一真源（`src/infra/errors/`）

- **唯一抛错入口**：无论在 oRPC 路由内（业务 Service）还是路由外（Middleware、Guard、参数装饰器、Controller），所有预期内错误一律 `throw new AppError(code, message?, options?)`（`src/infra/errors/app-error.ts`）；预期外系统故障保留原生 `Error`。`AppError` 保持零 `@orpc/*` 依赖，不按业务模块拆分 Error 子类，也不在中间件或守卫内自建局部异常类或工厂。
- **唯一处理出口**：`ErrorHandlerService`（`src/infra/errors/error-handler.ts`）统一负责异常归类（纯函数 `normalizeForOrpc` / `classifyHttpError`）、5xx 脱敏、可观测性记账（`requestContext.errorObserved` 幂等防重）与线协议编码：
  - oRPC 路由内：`AppOrpcModule.clientInterceptors` 只做薄桥接 `throw errorHandler.translateForOrpc(error)`，保留 oRPC 内部的 `reconcileORPCError` 契约对账与 OpenAPI 编码；
  - oRPC 路由外：`GlobalExceptionFilter` 透传 `ORPCHttpException`（补齐绕过 `clientInterceptors` 时的遥测），其余 Guard / 404 / 未捕获异常均走 `resolveHttpError`；
  - 流式前置校验：`BoundedJsonMiddleware` 通过 `writeNodeErrorResponse` 写回（HTTP/1.1 下 `413` / `415` 附带 `Connection: close`）。
- **上游协议约束（关键红线）**：
  - 所有错误 JSON 必须复用 `ORPCErrorJSON` 且仅含 `{ defined, code, message, data? }` 四个键，严禁附加 `status` 等额外字段（`@orpc/client` 的 `isORPCErrorJson()` 执行严格键白名单校验，多键会退化为 `MalformedResponseError`）。
  - `@orpc/server` 导出的 `DEFAULT_ERROR_STATUS` 实际值为 `400`（非 `500`）；判定 5xx 阈值与兜底状态码统一引用契约真源 `ERROR_STATUS_MAP.INTERNAL_SERVER_ERROR`（`500`）。

## 运行时与模块边界

- 本包为 Node 26 纯 ESM，进程入口 `src/main.ts` 使用顶层 `try { await bootstrap(); } catch`（遵守 `unicorn/prefer-top-level-await`），不写 `bootstrap().catch(...)`。
- `@orpc/*` 精确锁死 `2.0.0-beta.53`，`ORPCModule` 必须注入 `errorStatusMap: ERROR_STATUS_MAP`。
- `src/modules/` 按业务聚合平级拆分，模块内部严格单向 `Controller → Service → Repository / Mapper`；模块只导出 `Service` 不导出 `Repository`，每张活跃主表保持单一模块写归属，跨模块依赖保持无环 DAG。
