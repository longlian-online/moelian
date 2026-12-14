# 服务端可观测性架构与规范

本文档定义 `@moelian/api`（NestJS 12 + Winston + OpenTelemetry v3）的日志输出、敏感信息脱敏、请求上下文关联、链路追踪与指标采集契约。

## 初始化与生命周期边界

- **预加载入口**：生产容器通过 `node --enable-source-maps --import ./dist/instrumentation.mjs ./dist/main.mjs` 在加载 NestJS 与 Node HTTP 模块前初始化 OpenTelemetry（`apps/api/src/instrumentation.ts`）。`ObservabilityModule`（`@Global()`）在构造期幂等调用 `initializeTelemetry()`，并在 `onApplicationShutdown` 调用 `shutdownTelemetry()` 刷新队列并关闭 SDK。
- **按信号独立开关**：默认 `OTEL_LOGS_EXPORTER`、`OTEL_TRACES_EXPORTER`、`OTEL_METRICS_EXPORTER` 均为 `none`（`OTEL_SDK_DISABLED=true` 可全局关闭），未开启任何信号时跳过 SDK 初始化。
- **OTLP 地址安全守卫**：当某信号设为 `otlp` 时，从 `OTEL_EXPORTER_OTLP_<SIGNAL>_ENDPOINT` 或 `OTEL_EXPORTER_OTLP_ENDPOINT` 解析完整 `http://` / `https://` 地址；缺失或非法时仅关闭该信号并向 `stderr` 打印不含原始地址的告警，避免 SDK 回退到默认 `localhost`。
- **进程实例标识**：默认 `service.name=moelian-api`（可用 `OTEL_SERVICE_NAME` 覆盖），每进程自动生成唯一 `service.instance.id` 区分多副本指标（部署平台可通过 `OTEL_RESOURCE_ATTRIBUTES` 覆盖，不得多实例复用）。

## 结构化日志与本地开发控制台

日志由 `AppLoggerService`（`apps/api/src/infra/observability/logger.service.ts`）统一封装 Winston，同时挂载 `Console` 与 `OpenTelemetryTransportV3` 两个传输层：

- **格式与级别**：`LOG_LEVEL` 默认 `info`；`LOG_FORMAT` 支持 `auto`（默认）、`json`、`pretty`。仅当 `LOG_FORMAT=auto` 且 `NODE_ENV=development` 且 `stdout.isTTY` 时启用 `consola` 美化输出（`dev-console.ts`），其余场景一律输出单行 Console JSON。
- **美化控制台降噪**：`pretty` 模式下，除非 `LOG_LEVEL` 设为 `debug`/`verbose`/`silly`，自动抑制 Nest 启动框架噪声（`NestFactory`、`InstanceLoader`、`RoutesResolver`、`RouterExplorer`、`NestApplication`、`LocksModule`）以及 2xx 级别的本地开发存储静态资源（`/__dev/storage/*`）、CORS 预检（`OPTIONS`）与健康探针（`/healthz`、`/readyz`）请求摘要；`api.started` 在独立启动时渲染启动摘要盒（由 `pnpm dev` 编排器注入 `MOELIAN_DEV_ORCHESTRATED=true` 托管时降级为单行摘要，兼顾日志落盘与 `--watch` 重载提示），其余 `http.request.completed` 渲染单行请求摘要。
- **自动上下文字段**：所有业务与框架日志自动附加 `AsyncLocalStorage`（`request-context.ts`）中的 `request_id`、`method`、`route`；存在有效 OTel Span 时同步附加 `trace_id` 与 `span_id`。

## 请求追踪、路由归并与错误归因

- **根遥测中间件顺序**：`createRequestTelemetryMiddleware`（`request-telemetry.middleware.ts`）在 `configureApiApp()` 最外层挂载，先于守卫、限流、`BoundedJsonMiddleware`（413/415）与 404 兜底执行：
  - 服务端独立生成 UUID 写入 `X-Request-Id` 响应头（不信任客户端传入头）；链路启用时同步写入 `X-Trace-Id`。
  - 路由模板默认 `unmatched`；由全局 `TelemetryInterceptor`（`APP_INTERCEPTOR`）在命中控制器时将 `req.route?.path` 同步至 `requestContext.route` 与 OTel `RPCType.HTTP`，避免在日志或指标标签中泄露原始 URL 或查询串。
- **请求完成摘要与结果分桶**：响应 `close` 时输出 `http.request.completed`（含 `status_code`、`error_code`、`duration_ms`），并将 `app.outcome` 归入 5 个固定分桶：
  - `aborted`（`!res.writableFinished`）
  - `system_error`（`requestContext.systemError` 或 `statusCode >= 500`）
  - `business_rejection`（存在已建模 `requestContext.errorCode`）
  - `client_error`（未建模 4xx，如未匹配路由 404/405）
  - `success`
- **错误归因边界**：`ErrorHandlerService.observeError` 仅对 `defined: true` 的预期 4xx 或 5xx 写入 `requestContext.errorCode`；仅 5xx 置 `systemError = true`、在 Span 记录脱敏异常（固定消息 `服务端请求处理失败`）并按 `requestContext.errorObserved` 幂等输出一次 `server.error`。仅 `system_error` 与 `aborted` 将 OTel Span 标为 `ERROR`。

## 指标、链路与本地 Console 调试

官方自动埋点涵盖 `HttpInstrumentation`（默认启用稳定 HTTP 语义约定 `OTEL_SEMCONV_STABILITY_OPT_IN=http`，关闭出站请求埋点）、`PrismaInstrumentation`（仅开启 traces 时启用）与 `RuntimeNodeInstrumentation`（仅开启 metrics 时启用），并补充进程 RSS 与 CPU 读数：

| 指标名                                                              | 来源与含义                                      | 标签约束                                                                     |
| ------------------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------- |
| `http.server.request.duration`                                      | 官方 HTTP 耗时直方图（秒），用于 QPS 与 P95/P99 | 遵循稳定 HTTP 语义约定                                                       |
| `moelian.http.server.requests`                                      | 按路由模板与业务结果分类的请求计数              | 仅 `http.route` 与 `app.outcome`，严禁放入 `requestId` / `traceId` / 实体 ID |
| `http.server.active_requests`                                       | 正在处理的请求数                                | 无高基数标签                                                                 |
| `process.memory.usage` / `process.cpu.time`                         | 进程 RSS（字节）与 `user`/`system` CPU 秒数     | `cpu.mode`                                                                   |
| `v8js.memory.heap.used` / `v8js.gc.duration` / `nodejs.eventloop.*` | 官方 `runtime-node` 堆内存、GC 与事件循环指标   | 官方语义标签                                                                 |

- **批处理与导出参数**：批队列上限 `2048`、单批 `256`、周期 `1000ms`、批超时 `5000ms`、OTLP HTTP 超时 `3000ms`；指标周期 `OTEL_METRIC_EXPORT_INTERVAL` 默认 `10000ms`（最低 `1000ms`）。
- **本地终端预览链路与指标**（无需部署 Collector）：

```dotenv
OTEL_LOGS_EXPORTER=none
OTEL_TRACES_EXPORTER=console
OTEL_METRICS_EXPORTER=console
OTEL_TRACES_SAMPLER=parentbased_always_on
OTEL_METRIC_EXPORT_INTERVAL=10000
```

## 日志脱敏契约（`log-sanitizer.ts`）

- **敏感键名全量替换为 `[REDACTED]`**：正则匹配 `password|passwd|token|authorization|cookie|secret|signature|credential|^params$|^body$|^payload$`（新增结构化日志字段时避开这些敏感词，例如定时任务隔离令牌命名为 `lock_fence`）。
- **文本与堆栈清洗**：`redactText` 对日志文本、`Error.message` 与 `Error.stack` 清洗 `http(s)://`、`redis(s)://`、`postgres(ql)://` 中的内嵌凭据与查询参数、`key=value` 凭据对及 `Bearer` 头。
- **结构保护**：最大递归深度 `6`（超深截断为 `[Truncated]`）、数组上限 `100`、循环引用记为 `[Circular]`、`BigInt` 转字符串、`Date` 序列化为 ISO 字符串。脱敏器无法识别自由文本中的任意隐私信息，新增日志优先记录事件名、计数与状态枚举等最小字段。

## 验证

- **单元测试**：`pnpm exec vitest run apps/api/tests/unit/infra/log-sanitizer.spec.ts apps/api/tests/unit/infra/dev-console.spec.ts apps/api/tests/unit/infra/error-handler.spec.ts`
- **生产构建启动烟测**：`pnpm build:api && node apps/api/tests/smoke/production-boot.mjs`（实测 `--import ./dist/instrumentation.mjs` 预加载、伪造 `X-Request-Id` 拦截、URL 查询参数凭据脱敏、Scalar `/docs` 开关，以及向本地 Mock Collector 完整导出 `/v1/logs`、`/v1/traces`、`/v1/metrics` protobuf 载荷）。
