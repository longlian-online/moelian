# AGENTS.md

本文件适用于整个仓库。子目录有 `AGENTS.md` 时，优先遵循离目标文件最近的规范。

## 项目概况

Moelian 是基于 Nuxt 4、Vue 3、TypeScript 和 Vuetify 3 的漫画与小说阅读站。服务端使用 Nitro/H3、PostgreSQL、Prisma 7、腾讯云 COS、Winston 和 OpenTelemetry v3。

运行时版本以 `.node-version`（Node `26.13.1`）和 `package.json`（`engines` / `packageManager`，pnpm `12.21.0`）为准，并通过 `pnpm-workspace.yaml` 的 `engineStrict: true` 强制校验；依赖版本集中在 `pnpm-workspace.yaml` 的语义 `catalogs` 中管理。本地开发用 `pnpm install`（自动激活 Lefthook 钩子、生成 Prisma Client 并准备 Nuxt 类型）后直接运行统一编排入口 `pnpm dev`（如 `pnpm dev --admin`、`pnpm dev --api`、`pnpm dev --admin --env sit`、`pnpm dev --admin --api sit`、`pnpm dev doctor`、`pnpm dev down`）；纯 `local` 模式零 `.env` 即可自动拉起本地 PostgreSQL 17（默认端口 `55432`）、同步迁移、空库幂等 Seed 并启用本地磁盘对象存储（`.local/storage/`），OrbStack 下自动挂载绿锁 `https://*.moelian.orb.local` 网关。个人本地覆写放 `.env.local`，连接远端 SIT 环境按 `.env.sit.example` 创建 `.env.sit.local`；独立数据库命令支持 `pnpm run db:up` / `db:down` / `db:migrate` / `db:seed` / `db:reset`（`compose.yaml` 仅限本地开发）。项目采用 Nuxt 4 标准 `app/` 前端目录结构（`~` / `@` 指向 `app/`，`~~` / `@@` 指向仓库根目录）。

## 交付前验证

- 改动代码或配置后，运行 `pnpm check`（依次执行 `fmt:check`、`spell`、`lint`、`typecheck`、`knip`）和相关测试。缺少生成产物时先运行 `pnpm prepare`（或按需单独运行 `pnpm db:generate` 与 `pnpm -F @moelian/main exec nuxt prepare`）。
- `fmt` / `fmt:check` 由 Oxfmt 接管（2 空格、`printWidth: 100`、LF）；`lint` 运行 `oxlint-vize --type-aware --deny-warnings`（含 Type-Aware、Vize Vue 模板、跨端边界、文件命名与注释规则），禁止盲跑 `oxlint --fix`；`typecheck` 依次执行 TS 6（`vue-tsc -b`，覆盖全部 4 个 Project References）与 TS 7 原生 `tsc -b`（覆盖 `server` / `shared` / `node` 及服务端、共享、集成与冒烟测试）；`knip`（`knip.config.mts`）拦截死文件、死导出与死依赖。
- 使用 `pnpm exec vitest run <测试文件>` 跑相关测试，按风险补跑全量 `pnpm test`。涉及构建、配置、依赖或服务端运行时，运行 `pnpm build`。
- 修复缺陷时优先添加能复现问题的回归测试；新增 service、repository 分支、DTO 校验或复杂 composable 时添加对应单元测试。
- service 测试应 mock repository 或外部基础设施，覆盖成功路径和业务异常；纯数据访问行为则在适合的集成环境中验证，不用脆弱的实现细节断言代替行为验证。
- 纯文档改动运行 `pnpm run fmt:check`、`pnpm run spell` 和 `git diff --check`。交付时列出实际运行的检查、结果和未运行的原因。

## 界面与交互

- 保存成功、操作失败等即时反馈统一用 `$tip(message, options)`，避免用浏览器 `alert()`、Vuetify `v-alert` 或自定义 toast 重复实现。
- 删除等需要二次确认的操作使用 `useConfirm()`，实现见 `app/composables/useConfirm.ts`。
- 省略重复的副标题和说明横幅。单个指标的口径放在指标旁，完整说明放在文档里。
- `/admin` 复用已有表格、筛选和表单，保持操作与状态清晰。其余页面沿用站点主题和 Vuetify 组件，验证桌面与移动端的布局和主要操作。
- 管理后台统一沿用现有登录保护。项目没有通用角色权限体系，新增页面、菜单和接口不要自行按 `role` 或 `SuperAdmin` 限制访问，除非需求明确要求。
- 页面改动检查加载、空数据、异常、刷新和站内导航。阅读器按影响范围检查 RTL、单双页、条漫、小说滚动、缩放、键盘与触屏交互和进度恢复。涉及 SSR 时检查控制台水合警告。

## 前端入口

- 前端应用源码统一位于 `app/`（Nuxt 4 默认 `srcDir`）。`app/pages/` 是文件路由入口，负责参数校验、页面元信息、数据组装和布局；复用组件放 `app/components/`，组合逻辑放 `app/composables/`，跨页状态用 `app/stores/` 中的 Pinia store 或 `useState`。局部状态留在组件或 composable，避免跨 SSR 请求共享可变状态。
- 漫画阅读器从 `app/pages/manga/chapter/[id].vue` 和 `app/components/manga/` 查起。小说阅读器从 `app/pages/novel/chapter/[id].vue` 和 `app/components/novel/` 查起。
- `app/layouts/`、`app/middleware/`、`app/plugins/`、`app/utils/`、`app/workers/` 分别放布局、路由中间件、Nuxt 插件、通用辅助函数与 Web Worker。
- `nuxt.config.ts` 设置 `components.pathPrefix: false`，新增组件名须全仓库唯一。`/admin/**` 与 `/login` 当前使用客户端渲染，修改 `routeRules` 前检查鉴权、SEO 和水合影响。
- 新组件使用 Vue Composition API 和 `<script setup lang="ts">`，单文件组件顶层块顺序统一为 `<script>` → `<template>` → `<style>`；遵循相邻文件已有风格。
- 前端直接使用 Nuxt 4 自动导入：包括 Vue API/内置类型、Nuxt 组合式函数（不手写 `#imports` 或 `#app` 值导入）、Pinia（`@pinia/nuxt`）、Vuetify 模板组件及带前缀组合式函数（`useVDisplay` / `useVTheme` / `useVGoTo`）、`app/components/` 组件以及顶层 `app/{composables,stores,utils}`；嵌套目录（如 `app/utils/upload/*`）、Web Worker、普通第三方依赖与业务/契约 `import type` 仍须显式导入。模块别名统一约定：前端内部用 `~/*`，跨端共享模块用 `#shared/*`，服务端模块用 `#server/*`，生成产物或根路径用 `~~/*`；不要为了“统一”而批量改写无关 import。
- 页面首屏或 SSR 数据使用 `useFetch` / `useAsyncData`，避免在 setup 顶层用 `$fetch` 造成服务端与客户端重复请求。用户操作触发的一次性请求可使用 `$fetch`。
- SSR 渲染必须具有确定性。浏览器专属 API（如 `window`、`document`、`localStorage`、Canvas）应放在 `onMounted`、`.client` 文件、`import.meta.client` 分支或 `<ClientOnly>` 中，并为服务端渲染保留稳定占位。
- 路由跳转使用 `<NuxtLink>` 或 `navigateTo`；动态路由参数要先校验和转换，不能直接假设其类型或内容合法。

## 服务端入口与数据边界

- 本节描述旧 `apps/main/server/`（Nitro）过渡约定；处理 `apps/api/`（NestJS 12 + oRPC v2）或 `packages/contracts/` 时，优先遵循对应的 [apps/api/AGENTS.md](apps/api/AGENTS.md) 与 [packages/contracts/AGENTS.md](packages/contracts/AGENTS.md)。
- `server/api/` 是 Nitro API 入口，HTTP 方法由文件名后缀决定。Handler 负责取参、鉴权、校验并返回 DTO。统一使用现有的 `defineWrappedResponseHandler` 返回 `{ code, message, data }` 结构，除非目标端点明确需要流、文件或第三方回调协议。
- 需要登录态的端点使用 `requireUserSession(event)`；管理端端点还要遵循 `server/middleware/auth.ts` 与 `runtimeConfig.privateRoute` 的现有保护方式。
- `server/service/` 负责业务规则和异常。`server/repository/` 负责 Prisma 查询、事务和软删除过滤。列表和详情默认排除 `deleted_at` 非空记录，原子写入用事务，避免循环产生 N+1 查询。
- 服务端通用能力放 `server/utils/`，外部基础设施封装放 `server/lib/`。`server/utils/*`（如 `defineWrappedResponseHandler`、`getId`、`requireSessionUser`、`requireUploadAdmin`、`useDB`、`pagination`）直接使用 Nitro 自动导入；`server/types/business_exception`、`server/types/repository_error` 及 `server/lib/*` / `server/plugins/observability.ts` 中的 `h3`、`nitropack/runtime` 保持显式导入，以保证 Vitest 服务端单测独立可测。Prisma 7 由 `prisma.config.mts` 配置并生成至 `generated/prisma`；服务端通过 `useDB()` / `server/lib/prisma`（基于 `@prisma/adapter-pg`）访问数据库，并从 `~~/generated/prisma/client` 导入类型，不要另建无生命周期管理的 Client 实例；客户端与 `shared/` 仅允许从 `~~/generated/prisma/browser` 导入。
- 请求和响应类型优先复用 `shared/dto/`；跨端业务类型放在 `shared/types/`，服务端专属类型放在 `server/types/`。
- 外部输入包括 body、query、路径参数和回调载荷，均须在边界校验。新增请求 DTO 同时提供 Zod schema 和推导类型，handler 用 `.parse()` 或等价方式校验。
- API 外部字段遵循现有 DTO 的 camelCase；数据库字段保持 Prisma 模型中的 snake_case。映射应在 API/service 边界清楚完成，不要让数据库模型无意成为公开响应契约。
- 延续当前命名：Vue 组件使用 `PascalCase`，页面与布局使用 `kebab-case`（动态路由段除外），composable 使用 `useXxx`，工程脚本与工具链配置 TS 文件（如 `*.config.mts`、`lint/*.mts`、`scripts/*.mts`）统一使用 `.mts` 后缀。EdgeOne 需要读取并注入 Nuxt 配置，`nuxt.config.ts` 保留 `.ts` 后缀。测试使用 `.test.ts` 或 `.spec.ts` 并跟随所在目录惯例。
- 项目通过 Nuxt 4 Project References 全面开启 `strict: true`（含 `noUncheckedIndexedAccess`）。禁止新增 `any` 和无依据的 `as`，显式处理 `null`、`undefined` 和 `unknown`。
- 服务端不得导入页面、组件、客户端 composable 或其他仅浏览器可用代码；客户端不得导入 `server/` 实现或 `generated/prisma/client`；`shared/` 不得导入客户端模块、`server/` 实现或 `generated/prisma/client`（均由 `lint/boundaries.mts` 强制拦截）。
- 密钥只放在私有 `runtimeConfig`/环境变量中（会话密钥使用 `NUXT_APP_SECRET`）。只有可公开值才能放在 `runtimeConfig.public`；日志、错误信息和测试快照不得泄露 token、密码、COS 密钥或用户敏感数据。
- Vitest 单元测试按端侧边界放在 `tests/unit/{client,server,shared}/`（分别纳入 `nuxt.config.ts` 中对应的 `app` / `server` / `shared` tsconfig 类型检查）；单测中 mock 前端自动导入的 Nuxt 组合式函数应拦截 `#app/composables/*`（而非 `#app`），服务端 mock `useDB` / `pagination` 等 Nitro 工具统一使用 `vi.stubGlobal`。

## 数据库与改动边界

- 修改数据库结构时同步更新 `prisma/schema.prisma`，并创建新的迁移；不得编辑已经应用或提交的历史迁移来伪造新状态。
- 迁移考虑存量数据、空值与默认值、索引、约束和失败恢复。操作生产数据库或运行清空、重建、覆盖数据的命令须明确授权。
- 生成的 Prisma Client（`generated/prisma`）、`.nuxt/`、`.output/` 和 `node_modules/` 由工具维护。运行日志、临时文件和真实 `.env` 留在本地，绝不读取、修改或提交本地 `.env`。
- 先阅读目标文件、相邻实现和相关测试，再开始修改；优先做最小且完整的改动。
- 保留用户已有的未提交修改，不回滚、不覆盖，也不要顺手格式化或重构任务范围外的文件。
- 新增依赖前先确认现有依赖与 Nuxt 内建能力无法满足需求，并说明引入理由及客户端体积/服务端兼容影响；新依赖须归入 `pnpm-workspace.yaml` 对应语义 `catalog`、在 `package.json` 以 `catalog:<group>` 引用，并显式维护 `allowBuilds`。

## 编码与派生纪律

- **单一事实来源与自动派生**：同一份静态事实（错误规范、状态码、枚举、路由表等）全仓只写一处真源，其余映射、反向查找表与联合类型均在真源模块内由运行时派生或 TypeScript 类型推导生成，不手写平行键表或重复合并对象。
- **优先复用标准库与上游类型**：直接复用 ECMAScript 标准类型（如 `ErrorOptions`）及上游依赖已导出的类型与常量（如 `@orpc/server` 的 `ORPCErrorJSON`、`COMMON_ERROR_STATUS_MAP`），不自造镜像接口；共享派生表与类型守卫归口在真源模块导出，不由下游消费方二次组装。
- **纯逻辑与副作用出口分离**：将归类、校验、数据转换写成无副作用纯函数，日志、遥测、响应写回等副作用收口到单一出口执行，消除多分支重复记账与防重补丁。
- **零魔术字面量**：状态码阈值、协议错误码、配置常量统一引用真源常量，不在业务或基础设施分支散落裸数字与重复字符串。
- **可选字段直传与克制条件展开**：对原生忽略 `undefined` 的对象契约（如 Prisma `where` / `data`），直接传 `field: value` 而不堆叠 `...(x !== undefined ? { x } : {})`，也不引入对象清洗工具库削弱字面量上下文类型检查；存在跨字段组合条件时先建基础对象再用 `if` 赋值。仅对 `'key' in obj` 敏感的协议/SDK 选项（如 Cookie options、日志载荷、`ErrorOptions`）或数组拼装，在 1–2 个条件内使用条件展开。

## 注释规范

- **删除优先与保留标准（Keeper test）**：默认不写注释；仅在注释承载类型系统无法表达的不可替代事实时保留——(1) 外部约束（上游库怪癖、COS/API/浏览器契约）、(2) 非类型化不变量或调用顺序、(3) 签名未体现的契约细节（单位、归一化、边界、非显然默认值）、(4) 刻意反直觉逻辑、(5) 不可逆副作用或安全/性能边界、(6) 指向权威测试或架构文档的活链接。复述代码、参数/字段回声、分段横幅、注释掉的死代码、历史/PR 讨论和内部导出的冗余 JSDoc 一律整段删除而非压缩。
- **两行上限与 JSDoc 边界**：连续行注释与块/JSDoc 注释的正文均不超过 2 行（由 Oxlint 强制门禁，机械细节以规则实现为准）；单行 JSDoc 写在同一行（`/** … */`）；本仓库为内部应用，导出默认不写 JSDoc，仅在签名不足以表达契约时写 ≤2 行正文（必要时附至多 1 个 `@example`）；持久设计理由与业务口径归档至 `docs/engineering/`，不维护独立的“保留注释清单”文档。
- **标记词规范**：统一使用 `HACK:`、`SAFETY:`、`PERF:`、`TODO(owner, trigger):`（禁止模糊的 `FIXME`、`XXX`、`NOTE`）；有意吞掉异常写裸 `// pass`；所有 lint 禁用指令末尾必须附 `-- <why>`。

## Git 与项目文档

- 从最新的 `main` 创建工作分支，命名为 `<type>/<简短英文说明>_<MMDD>`，例如 `feat/add-admin-echarts_0918` 或 `fix/reader-progress_0918`。`MMDD` 是建分支当天的月份和日期。AI 分支沿用该格式，禁用 `codex/` 等工具名前缀。创建分支后，将对应的 Linear Issue 转为「开发中」。
- Commit 使用 `<type>(<scope>): <中文主题>`，主题最多 50 字符。允许的 type 为 `upd`、`feat`、`fix`、`docs`、`style`、`refactor`、`chore`、`revert`。Merge commit 可保留 Git 默认消息。
- PR 标题和描述用中文，并写明改动和验证结果。`main` 只通过 PR 合并。`sit` 无需 PR 验证，仅管理员可直接 push。`pnpm install` 会通过 `prepare` 自动激活 Lefthook（`pre-commit` 与中文 `commit-msg`）；钩子配置和贡献流程见 [CONTRIBUTING.md](CONTRIBUTING.md)。
- 产品定位见 [PRODUCT.md](PRODUCT.md)，工程经验和排查流程见 [docs/engineering/](docs/engineering/)。修改业务口径时同步更新文档。
