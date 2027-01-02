# 编码、派生与注释规范

机械排版与静态规则以 [oxfmt.config.mts](../../oxfmt.config.mts)、[oxlint.config.mts](../../oxlint.config.mts) 及 `lint/` 为准。本文件只记录需要人工判断的编码、类型、注释与安全契约。

## 编码与派生纪律

- **单一事实来源与自动派生**：同一静态事实（错误规范、状态码、枚举、路由表等）全仓只写一处真源，其余映射、反向查找表与联合类型均在真源模块内由运行时派生或 TypeScript 类型推导生成，不手写平行键表或重复合并对象。
- **优先复用标准库与上游类型**：直接复用 ECMAScript 标准类型（如 `ErrorOptions`）及上游已导出类型与常量（如 `@orpc/server` 的 `ORPCErrorJSON`、`COMMON_ERROR_STATUSES`），不自造镜像接口；共享派生表与类型守卫由真源模块统一导出，不在下游消费方二次组装。
- **纯逻辑与副作用出口分离**：归类、校验与数据转换写成无副作用纯函数；日志、遥测与响应写回收口到单一出口执行，消除多分支重复记账与防重补丁。
- **零魔术字面量**：状态码阈值、协议错误码与配置常量统一引用真源常量，避免裸数字和重复字符串散落在业务或底座分支中。
- **单调时钟与墙钟分离**（由 [prefer-monotonic-clock.mts](../../lint/rules/prefer-monotonic-clock.mts) 机械门禁守卫）：进程内耗时统计、冷却窗口、UI 倒计时与轮询截止时间统一使用单调时钟 `performance.now()`（防 NTP 校时回拨或系统时间跳变，且未触发初值用 `null` 或 `-Infinity`，不用易与刚启动时钟重叠的 `0`）；`Date.now()` 仅用于日历分桶、持久化/跨端时间戳、文件 `lastModified` 与 Unix Epoch 秒签名。
- **可选字段直传与克制条件展开**：
  - 仅对原生忽略 `undefined` 的写参对象（如 Prisma 8 `create` / `update` 载荷）直接传 `field: value`，不逐字段堆叠 `...(x !== undefined ? { x } : {})`；Prisma 8 `where` 条件对象在编译期与运行期双拒绝 `undefined`，可选过滤统一通过 `.with(optionalFilters({ ... }))` 或 `.with((q) => ...)` 表达（关系/组合谓词内按需对 `and(...)` / `or(...)` 数组做条件展开）。
  - 仅对 `'key' in obj` 敏感的协议/SDK 选项（如 Cookie options、日志载荷、`ErrorOptions`）或数组拼装，在 1–2 个条件内使用条件展开。
- **克制使用 `readonly`（所有权边界原则）**：
  - `readonly` 仅用于「原地修改会污染多方共享事实或破坏生命周期不变量」的场景：模块级 `as const` / `Readonly<Record<...>>` 静态真源、跨订阅者共享的外部快照 / Vue `readonly()`、类 DI 依赖与实体/异常不可变身份键，以及需直接兼容 `as const` 上游实参的纯工具函数。
  - 组件 `Props`、Store、局部 `useState`、业务 DTO 及 Service/Repository/Mapper 瞬时入参/返回值默认不写字段级 `readonly` 与 `ReadonlyArray`；不为迎合只读类型而在业务数据流中写出无意义的 `[...arr]` 运行时拷贝。

## TypeScript、命名与安全红线

- **严格类型**：全仓启用 `strict: true`（含 `noUncheckedIndexedAccess`）；拒绝新增 `any` 与无依据的 `as`，显式收窄 `null`、`undefined` 与 `unknown`。
- **命名与后缀**：
  - Vue 与 React 组件文件用 `PascalCase`；Nuxt 页面与布局用 `kebab-case`（动态路由段除外）；composable / Hook 用 `useXxx`。
  - 工程脚本与工具链配置 TS 文件（`*.config.mts`、`lint/*.mts`、`scripts/*.mts`）统一使用 `.mts`；`nuxt.config.ts` 与 `vite.config.ts` 保留 `.ts`。
  - 测试文件沿用所在目录的 `.spec.ts` 或 `.test.ts` 惯例。
- **敏感信息零泄露**：日志、错误响应体、前端公开配置与测试快照严禁出现 token、密码、COS 密钥或用户隐私数据。

## 注释规范

- **删除优先与保留标准（Keeper test）**：默认不写注释；仅在注释承载类型系统无法表达的不可替代事实时保留：
  1. 外部约束（上游库怪癖、COS/API/浏览器契约）；
  2. 非类型化不变量或调用顺序；
  3. 签名未体现的契约细节（单位、归一化、边界、非显然默认值）；
  4. 刻意反直觉的逻辑；
  5. 不可逆副作用或安全/性能边界；
  6. 指向权威测试或工程文档的活链接。
  - 复述代码、参数/字段回声、分段横幅、注释掉的死代码与历史 PR 讨论一律整段删除。
- **两行上限与 JSDoc 边界**（由 `lint/rules/max-comment-lines.mts` 与 `single-line-jsdoc.mts` 强制拦截）：连续行注释与块/JSDoc 注释正文均不超过 2 行；单行 JSDoc 写在同一行（`/** … */`）；内部导出默认不写 JSDoc，仅在签名不足以表达契约时写 ≤ 2 行正文（必要时附至多 1 个 `@example`）。跨端 SDK 深模块 `@moelian/upload-engine` 经 `allowMultilineJsdoc: true` 放开公开 API 的多段 TSDoc 书写，`//` 行注释与单行 JSDoc 规则保持不变。
- **标记词规范**：统一使用 `HACK:`、`SAFETY:`、`PERF:`、`TODO(owner, trigger):`（替代模糊的 `FIXME` / `XXX` / `NOTE`）；有意吞掉异常写裸 `// pass`；所有 lint 禁用指令末尾必须附 `-- <why>`。
