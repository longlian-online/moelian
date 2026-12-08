# 服务端可观测性

服务端使用 Winston 输出 Console JSON，自动附加请求标识、请求摘要及异常信息。打印日志和按请求关联日志无需日志存储服务，默认不发送远程日志。

保留可选的标准 OTLP/HTTP protobuf 导出能力，应用只需知道 Collector 地址，由 Collector 负责后端路由。

已实现 HTTP 请求链路、Prisma Client 自动埋点、HTTP 指标和 Node 运行时指标，均默认关闭。尚未接入浏览器遥测和 COS 调用埋点。`X-Request-Id` 始终可用，启用链路后额外返回 `X-Trace-Id`，日志同步附加 `trace_id` 和 `span_id`。

## 当前使用：输出日志

按 `.env.example` 保留 `OTEL_LOGS_EXPORTER=none`，日志端点留空即可。请求中的 `logger.error('处理失败', { error })` 会自动附加 `request_id`，同一请求的其他日志使用相同标识。

Console 只是输出通道，不负责长期保存、集中检索或绘制仪表盘。

## 本地查看链路和指标

本地 `.env` 可设置以下值，再运行 `pnpm dev`：

```dotenv
OTEL_LOGS_EXPORTER=none
OTEL_TRACES_EXPORTER=console
OTEL_METRICS_EXPORTER=console
OTEL_TRACES_SAMPLER=parentbased_always_on
OTEL_METRIC_EXPORT_INTERVAL=10000
```

此模式直接在终端输出完成的 span 和周期指标，无需部署 Collector 或存储服务。首次请求后会看到 HTTP span；涉及数据库操作时会看到 `prisma:client:*` 和可用的引擎 span。关闭应用会刷新已采集数据。日志、链路、指标分别初始化，日志导出关闭不会影响另外两种信号。

官方 HTTP instrumentation 负责真实网络请求的 span、异步上下文、上游 W3C `traceparent` 接续和耗时统计。Nitro 插件与 Nuxt 服务端插件共同补充路由模板、业务码、响应头、`request_id` 及异常结果，不包裹或替换 `h3App.handler`：SSR 页面由 Nuxt 服务端插件记录归一化后的 `vue-router` 模板替代 `/**`，CSR 页面与静态资源前缀按受控白名单归并；绕过 `beforeResponse` 的错误、重定向、静态资源及客户端中断请求会在结束前兜底填充路由模板或 `unmatched`。SSR 内部请求沿用外层上下文，不重复创建 HTTP span，也不会覆盖外层路由。未知系统异常以及业务码 `50000` 会标记为 ERROR，普通参数错误、业务拒绝及 HTTP 4xx 不算系统故障。原有响应结构和 HTTP 状态不变。

链路导出暂不过滤属性，原样保留官方埋点采集的字段，包括 Prisma `db.query.text`（参数化 SQL，不含绑定参数值）、URL 路径与查询串以及异常事件。日志仍经 Winston 脱敏；如后续需要限制链路字段，应在 Collector 侧或导出器中重新加入过滤。

## 指标

| OTel 指标名                    | 用途                                                                  |
| ------------------------------ | --------------------------------------------------------------------- |
| `http.server.request.duration` | 官方 HTTP 耗时直方图，单位秒，count 可计算 QPS，bucket 可计算 P95/P99 |
| `moelian.http.server.requests` | 按路由和业务结果分类的请求计数，可计算系统失败率                      |
| `http.server.active_requests`  | 正在处理的请求数                                                      |
| `process.memory.usage`         | 进程 RSS，单位字节                                                    |
| `v8js.memory.heap.used`        | 各 V8 堆空间已使用内存，单位字节，合计时按实例求和                    |
| `process.cpu.time`             | 用户态与系统态 CPU 累计秒数                                           |
| `nodejs.eventloop.delay.p99`   | 当前采集周期内事件循环 P99 延迟，单位秒                               |
| `nodejs.eventloop.utilization` | 当前采集周期内事件循环利用率                                          |
| `v8js.gc.duration`             | GC 耗时直方图，实际发生 GC 后产生数据                                 |

默认使用稳定 HTTP 语义约定（`OTEL_SEMCONV_STABILITY_OPT_IN=http`）。业务结果计数只使用路由模板和固定结果分类；requestId、traceId、用户或作品 ID 不作为指标标签。HTTP 直方图计数不受 trace 采样影响；业务拒绝与系统失败分开统计。

默认每 10 秒导出指标，可通过 `OTEL_METRIC_EXPORT_INTERVAL` 调整，最短 1 秒。堆内存、GC 和事件循环使用官方 runtime-node instrumentation；插件未提供的进程 RSS 和 CPU 由少量 Node 内置 API 读数补充，不再自行实现 GC 观察器或事件循环采样器。

每个进程自动生成 `service.instance.id`，用于区分多副本的指标；如部署平台提供唯一的实例名称，可通过 `OTEL_RESOURCE_ATTRIBUTES` 中的同名属性覆盖。此值在进程生命周期内保持不变，不应在多个运行实例间复用。

OTLP 地址必须是完整的 HTTP 或 HTTPS 地址；缺失或无效时关闭对应信号的导出，避免 SDK 回退到默认 localhost。告警不会打印地址或其中可能包含的凭据。

## 日志行为

- 每次请求生成独立 UUID 并通过 `X-Request-Id` 返回；不接受客户端提供的请求标识。
- 请求内业务日志自动附加 `request_id`、HTTP 方法和路由模板。未匹配路由记为 `unmatched`，不记录原始 URL 或查询串。
- 请求完成记录 `http.request.completed`，包含 HTTP 状态、可用的业务码及总耗时。鉴权中间件提前返回也会记录。
- 参数校验和业务拒绝通过摘要的业务码体现；统一响应包装器捕获的未知异常，以及交给全局错误入口处理的异常，会记录错误及堆栈。不对任意业务代码手动打印的异常做全局去重。原有响应结构和 HTTP 状态保持不变。
- 常见凭据字段、body/payload/params、URL 查询串会过滤；日志文本、异常消息和堆栈中的 Bearer 凭据也会完整过滤。深层对象和循环引用受到限制。过滤不能识别任意自由文本中的个人信息，新增日志应优先记录事件名、数量、结果等最小字段。
- 不收集 Prisma 查询文本和参数。旧版 COS 解压回调及 NATS 消息处理已移除，不再产生对应的回调、消费重试或死信日志；COS 存储和管理端上传暂存单元 API 仍通过现有请求日志记录结果。

OTLP 批处理队列上限 2048 条，每批最多 256 条，每秒发送；HTTP 超时 3 秒，批处理导出超时 5 秒。导出失败不影响请求响应，Console 继续输出；队列满或长期不可用时可能丢失远程日志。正常关闭通过 Nitro `close` 刷新队列，强制结束进程无法保证刷新。

## 验证

1. 请求无需访问数据库的管理 API（不携带登录 Cookie），检查 `X-Request-Id` 及 Console 中的请求摘要。
2. 启用远程导出时，暂停接收端，确认请求继续正常响应；关闭应用，确认无需等待无限重试。

自动测试使用本地 HTTP 接收器验证三种信号的 protobuf 请求、资源字段、独立开关和退出刷新；实际 H3 服务配合官方 HTTP instrumentation 验证父子 span、并发隔离、路由指标、HTTP 200 系统异常及路由兜底。Prisma Client 测试只连接不可达的本机地址，验证真实客户端埋点，不操作数据库；成功查询的引擎耗时仍需在独立测试库验证。

回归测试覆盖 Bearer 凭据在日志文本、异常消息和堆栈中的脱敏、并发请求标识隔离、请求摘要字段，以及统一响应包装器对系统异常、业务拒绝和校验失败的日志与响应行为。

构建后可执行 `node tests/smoke/otel-production.mjs`，验证实际 Nitro 产物在普通启动、预加载、日志关闭、仅启用指标及全部关闭时的请求标识、traceId、业务码、脱敏、指标及无重复导出。脚本使用本机随机端口，并将数据库地址覆盖为不可达的本机测试地址；只请求未登录管理接口及参数校验失败的接口，不执行数据库操作。
