# AGENTS.md

本文件适用于整个仓库。子目录有 `AGENTS.md` 时，优先遵循离目标文件最近的规范。

## 项目概况

Moelian 是面向百合漫画与小说阅读的 Monorepo 仓库，包含三个独立应用与三个内部共享包：

- `apps/main`（`@moelian/main`）：公开阅读主站，基于 Nuxt 4、Vue 3、TypeScript 和 Vuetify 3，无数据库连接、无登录态，仅消费 `@moelian/contracts/public` 并提供轻量 SEO 路由（`robots.txt`、`sitemap.xml`）。
- `apps/admin`（`@moelian/admin`）：独立内容管理后台，基于 Vite、React 19、HeroUI v3 与 TanStack，见 [apps/admin/AGENTS.md](apps/admin/AGENTS.md)（如有）与 `_notes/admin/`。
- `apps/api`（`@moelian/api`）：唯一后端服务，基于 NestJS 12、oRPC v2、PostgreSQL 17、Prisma 7、腾讯云 COS、Winston 与 OpenTelemetry v3，见 [apps/api/AGENTS.md](apps/api/AGENTS.md)。
- `packages/contracts`（`@moelian/contracts`）：零构建同构接口契约、错误与时区单一真源，见 [packages/contracts/AGENTS.md](packages/contracts/AGENTS.md)。
- `packages/db`（`@moelian/db`）：Prisma 7 Schema、迁移与数据库客户端封装。
- `packages/upload-engine`（`@moelian/upload-engine`）：跨端漫画/小说上传预处理与对象存储编排引擎。

运行时版本以 `.node-version`（Node `26.13.1`）和 `package.json`（`engines` / `packageManager`，pnpm `12.21.0`）为准，并通过 `pnpm-workspace.yaml` 的 `engineStrict: true` 强制校验；依赖版本集中在 `pnpm-workspace.yaml` 的语义 `catalogs` 中管理。本地开发用 `pnpm install`（自动激活 Lefthook 钩子、生成 Prisma Client 并准备 Nuxt 类型）后直接运行统一编排入口 `pnpm dev`（如 `pnpm dev --main`、`pnpm dev --admin`、`pnpm dev --admin --main`、`pnpm dev --api`、`pnpm dev --main --api sit`、`pnpm dev --admin --env sit`、`pnpm dev doctor`、`pnpm dev down`）；纯 `local` 模式零 `.env` 即可自动拉起本地 PostgreSQL 17（默认端口 `55432`）、同步迁移、空库幂等 Seed 并启用本地磁盘对象存储（`.local/storage/`），OrbStack 下自动挂载绿锁 `https://*.moelian.orb.local` 网关。个人本地覆写放 `.env.local`，连接远端 SIT 环境按 `.env.sit.example` 创建 `.env.sit.local`；独立数据库命令支持 `pnpm run db:up` / `db:down` / `db:migrate` / `db:seed` / `db:reset`（`compose.yaml` 仅限本地开发）。

## 交付前验证

- 改动代码或配置后，运行 `pnpm check`（依次执行 `fmt:check`、`spell`、`lint`、`typecheck`、`knip`）和相关测试。缺少生成产物时先运行 `pnpm prepare`（或按需单独运行 `pnpm db:generate` 与 `pnpm -F @moelian/main exec nuxt prepare`）。
- `fmt` / `fmt:check` 由 Oxfmt 接管（2 空格、`printWidth: 100`、LF）；`lint` 运行 `oxlint-vize --type-aware --deny-warnings`（含 Type-Aware、Vize Vue 模板、跨端边界、文件命名与注释规则），禁止盲跑 `oxlint --fix`；`typecheck` 依次执行 TS 6（覆盖全部工作区与 `apps/main` `vue-tsc -b`）与 TS 7 原生 `tsc -b`；`knip`（`knip.config.mts`）拦截全仓死文件、死导出、死依赖与无效 catalog 条目。
- 使用 `pnpm exec vitest run <测试文件>` 跑相关测试，按风险补跑全量 `pnpm test`（配置 `API_TEST_DATABASE_URL` 时同时运行真实 PG 17 集成测试）。涉及构建、配置、依赖或服务端运行时，按影响范围运行 `pnpm build:api`、`pnpm build:admin`、`pnpm build:main` 及 `node apps/api/tests/smoke/production-boot.mjs`。
- 修复缺陷时优先添加能复现问题的回归测试；新增 service、repository 分支、DTO 校验或复杂 composable 时添加对应单元测试。
- service 测试应 mock repository 或外部基础设施，覆盖成功路径和业务异常；纯数据访问行为则在适合的集成环境中验证，不用脆弱的实现细节断言代替行为验证。
- 纯文档改动运行 `pnpm run fmt:check`、`pnpm run spell` 和 `git diff --check`。交付时列出实际运行的检查、结果和未运行的原因。

## 界面与交互

- 主站保存成功、操作失败等即时反馈统一用 `$tip(message, options)`，避免用浏览器 `alert()`、Vuetify `v-alert` 或自定义 toast 重复实现。
- 省略重复的副标题和说明横幅。单个指标的口径放在指标旁，完整说明放在文档里。
- 公开主站页面沿用站点主题和 Vuetify 组件，验证桌面与移动端的布局和主要操作；管理后台页面统一位于 `apps/admin`，沿用登录保护且不自行引入通用角色权限分支（除非需求明确要求）。
- 页面改动检查加载、空数据、异常、刷新和站内导航。阅读器按影响范围检查 RTL、单双页、条漫、小说滚动、缩放、键盘与触屏交互和进度恢复。涉及 SSR 时检查控制台水合警告。

## 主站前端入口（`apps/main`）

- 主站前端应用源码统一位于 `apps/main/app/`（Nuxt 4 默认 `srcDir`，`~` / `@` 指向 `apps/main/app/`，`~~` / `@@` 指向 `apps/main/` 根目录）。`app/pages/` 是文件路由入口，负责参数校验、页面元信息、数据组装和布局；复用组件放 `app/components/`，组合逻辑放 `app/composables/`，跨页状态用 `app/stores/` 中的 Pinia store 或 `useState`，纯前端类型放 `app/types/`。局部状态留在组件或 composable，避免跨 SSR 请求共享可变状态。
- 漫画阅读器从 `apps/main/app/pages/manga/chapter/[id].vue` 和 `apps/main/app/components/manga/` 查起；小说阅读器从 `apps/main/app/pages/novel/chapter/[id].vue` 和 `apps/main/app/components/novel/` 查起（消费 `novel.blocks` 原生 SSR 输出）；独立搜索页从 `apps/main/app/pages/search.vue` 查起。
- `app/layouts/`、`app/plugins/`、`app/types/`、`app/utils/` 分别放布局、Nuxt 插件、纯前端类型与通用辅助函数。
- `apps/main/nuxt.config.ts` 设置 `components.pathPrefix: false`，新增组件名须在 `apps/main` 唯一。主站不含 `/admin` 或 `/login` 路由，直接访问返回 `404`。
- 新组件使用 Vue Composition API 和 `<script setup lang="ts">`，单文件组件顶层块顺序统一为 `<script>` → `<template>` → `<style>`；遵循相邻文件已有风格。
- 主站前端直接使用 Nuxt 4 自动导入：包括 Vue API/内置类型、Nuxt 组合式函数（不手写 `#imports` 或 `#app` 值导入）、Pinia（`@pinia/nuxt`）、Vuetify 模板组件及带前缀组合式函数（`useVDisplay` / `useVTheme` / `useVGoTo`）、`app/components/` 组件以及顶层 `app/{composables,stores,utils}`；第三方依赖与 `import type`（包括 `~/types/*` 与 `@moelian/contracts/*`）仍须显式导入。
- 主站全部公开数据通过 `usePublicApi()`（`apps/main/app/composables/usePublicApi.ts`，基于 `@orpc/openapi/fetch` 与 `@moelian/contracts/public`，自动区分 SSR `apiInternalBaseUrl` 与浏览器 `public.apiBaseUrl`，固定 `credentials: 'omit'`）调用 `apps/api`。页面首屏或 SSR 数据使用 `useAsyncData`，用户操作触发的一次性请求可直接调用 `usePublicApi()`。
- SSR 渲染必须具有确定性。浏览器专属 API（如 `window`、`document`、`localStorage`、Canvas）应放在 `onMounted`、`.client` 文件、`import.meta.client` 分支或 `<ClientOnly>` 中，并为服务端渲染保留稳定占位。
- 路由跳转使用 `<NuxtLink>` 或 `navigateTo`；动态路由参数须用 `@moelian/contracts/public` 导出的 Zod schema 校验转换，不能直接假设其类型或内容合法。

## 服务端与跨包边界

- 全部业务接口、鉴权、对象存储签名、定时任务与 OpenTelemetry/Winston 可观测性均归口在 `apps/api/`（遵循 [apps/api/AGENTS.md](apps/api/AGENTS.md)）与 `packages/contracts/`（遵循 [packages/contracts/AGENTS.md](packages/contracts/AGENTS.md)）。
- `apps/main/server/` 仅保留极轻量无 DB 的 SEO 路由 `routes/robots.txt.ts` 与 `routes/sitemap.xml.ts`（通过 `@moelian/contracts/public` 调用 `apps/api`）。
- 边界红线由 `lint/boundaries.mts` 与 `tests/lint/boundaries.spec.ts` 强制拦截：
  - `apps/main` 全域禁止导入 `@moelian/db` / Prisma、`@moelian/contracts/{admin,auth}`、`@moelian/upload-engine`、`@moelian/{api,admin}` 及跨工作区相对路径；`apps/main/app` 与 `apps/main/server` 保持双向隔离。
  - `apps/admin` 禁止导入 `@moelian/db`、`@moelian/contracts/public`、`@moelian/upload-engine/server` 与 Vue/Nuxt/NestJS 框架。
  - `packages/contracts` 与 `packages/db` 双向隔离且禁止反向依赖 `apps/*`。
- 延续当前命名：Vue 组件使用 `PascalCase`，页面与布局使用 `kebab-case`（动态路由段除外），composable 使用 `useXxx`，工程脚本与工具链配置 TS 文件（如 `*.config.mts`、`lint/*.mts`、`scripts/*.mts`）统一使用 `.mts` 后缀。`nuxt.config.ts` 与 `vite.config.ts` 保留 `.ts` 后缀。测试使用 `.test.ts` 或 `.spec.ts` 并跟随所在目录惯例。
- 全仓全面开启 `strict: true`（含 `noUncheckedIndexedAccess`）。禁止新增 `any` 和无依据的 `as`，显式处理 `null`、`undefined` 和 `unknown`。
- 密钥只放在私有环境变量中（如 `apps/api` 的 `JWT_SECRET`、`COS_SECRET_KEY`）。只有可公开值才能放在 `runtimeConfig.public` 或 `VITE_*`；日志、错误信息和测试快照不得泄露 token、密码、COS 密钥或用户敏感数据。
- `apps/main` Vitest 单元测试按端侧边界放在 `apps/main/tests/unit/{client,server}/`（分别纳入 `apps/main/nuxt.config.ts` 对应的 `app` / `server` tsconfig 类型检查）；单测中 mock Nuxt 自动导入应拦截 `#app/composables/*`（或 `#app/nuxt`），Nitro 全局工具统一使用 `vi.stubGlobal`。

## 数据库与改动边界

- 修改数据库结构时同步更新 `packages/db/prisma/schema.prisma`，并创建新的迁移；不得编辑已经应用或提交的历史迁移来伪造新状态。
- 迁移考虑存量数据、空值与默认值、索引、约束和失败恢复。操作生产数据库或运行清空、重建、覆盖数据的命令须明确授权。
- 生成的 Prisma Client（`packages/db/src/generated/prisma`）、`.nuxt/`、`.output/`、`dist/` 和 `node_modules/` 由工具维护。运行日志、临时文件和真实 `.env` 留在本地，绝不读取、修改或提交本地 `.env`。
- 先阅读目标文件、相邻实现和相关测试，再开始修改；优先做最小且完整的改动。
- 保留用户已有的未提交修改，不回滚、不覆盖，也不要顺手格式化或重构任务范围外的文件。
- 新增依赖前先确认现有依赖与内建能力无法满足需求，并说明引入理由及客户端体积/服务端兼容影响；新依赖须归入 `pnpm-workspace.yaml` 对应语义 `catalog`、在 `package.json` 以 `catalog:<group>` 引用，并显式维护 `allowBuilds`。

## 编码与派生纪律

- **单一事实来源与自动派生**：同一份静态事实（错误规范、状态码、枚举、路由表等）全仓只写一处真源，其余映射、反向查找表与联合类型均在真源模块内由运行时派生或 TypeScript 类型推导生成，不手写平行键表或重复合并对象。
- **优先复用标准库与上游类型**：直接复用 ECMAScript 标准类型（如 `ErrorOptions`）及上游依赖已导出的类型与常量（如 `@orpc/server` 的 `ORPCErrorJSON`、`COMMON_ERROR_STATUS_MAP`），不自造镜像接口；共享派生表与类型守卫归口在真源模块导出，不由下游消费方二次组装。
- **纯逻辑与副作用出口分离**：将归类、校验、数据转换写成无副作用纯函数，日志、遥测、响应写回等副作用收口到单一出口执行，消除多分支重复记账与防重补丁。
- **零魔术字面量**：状态码阈值、协议错误码、配置常量统一引用真源常量，不在业务或基础设施分支散落裸数字与重复字符串。
- **可选字段直传与克制条件展开**：对原生忽略 `undefined` 的对象契约（如 Prisma `where` / `data`），直接传 `field: value` 而不堆叠 `...(x !== undefined ? { x } : {})`，也不引入对象清洗工具库削弱字面量上下文类型检查；存在跨字段组合条件时先建基础对象再用 `if` 赋值。仅对 `'key' in obj` 敏感的协议/SDK 选项（如 Cookie options、日志载荷、`ErrorOptions`）或数组拼装，在 1–2 个条件内使用条件展开。
- **克制使用 `readonly`（所有权边界原则）**：`readonly` 是「共享事实与生命周期不变量」的所有权边界宣言，而非数据流转的默认修饰——仅在原地修改会污染多方共享事实（模块级 `as const` / `Readonly<Record<...>>` 静态真源、跨订阅者共享的外部快照 / Vue `readonly()`）或破坏对象构造期生命周期不变量（类 DI 依赖、异常/实体不可变身份键），以及纯工具函数需直接兼容 `as const` 上游实参时使用。组件 `Props`、Store、局部 `useState`、业务 DTO 及 Service/Repository/Mapper 瞬时入参/返回值默认不写字段级 `readonly` 与 `ReadonlyArray`，不得在业务数据流中为迎合只读类型而写出无意义的 `[...arr]` 运行时拷贝。

## 注释规范

- **删除优先与保留标准（Keeper test）**：默认不写注释；仅在注释承载类型系统无法表达的不可替代事实时保留——(1) 外部约束（上游库怪癖、COS/API/浏览器契约）、(2) 非类型化不变量或调用顺序、(3) 签名未体现的契约细节（单位、归一化、边界、非显然默认值）、(4) 刻意反直觉逻辑、(5) 不可逆副作用或安全/性能边界、(6) 指向权威测试或架构文档的活链接。复述代码、参数/字段回声、分段横幅、注释掉的死代码、历史/PR 讨论和内部导出的冗余 JSDoc 一律整段删除而非压缩。
- **两行上限与 JSDoc 边界**：连续行注释与块/JSDoc 注释的正文均不超过 2 行（由 Oxlint 强制门禁，机械细节以规则实现为准）；单行 JSDoc 写在同一行（`/** … */`）；本仓库为内部应用，导出默认不写 JSDoc，仅在签名不足以表达契约时写 ≤2 行正文（必要时附至多 1 个 `@example`）；持久设计理由与业务口径归档至 `docs/engineering/`，不维护独立的“保留注释清单”文档。
- **标记词规范**：统一使用 `HACK:`、`SAFETY:`、`PERF:`、`TODO(owner, trigger):`（禁止模糊的 `FIXME`、`XXX`、`NOTE`）；有意吞掉异常写裸 `// pass`；所有 lint 禁用指令末尾必须附 `-- <why>`。

## Git 与项目文档

- 从最新的 `main` 创建工作分支，命名为 `<type>/<简短英文说明>_<MMDD>`，例如 `feat/add-admin-echarts_0918` 或 `fix/reader-progress_0918`。`MMDD` 是建分支当天的月份和日期。AI 分支沿用该格式，禁用 `codex/` 等工具名前缀。创建分支后，将对应的 Linear Issue 转为「开发中」。
- Commit 使用 `<type>(<scope>): <中文主题>`，主题最多 50 字符。允许的 type 为 `upd`、`feat`、`fix`、`docs`、`style`、`refactor`、`chore`、`revert`。Merge commit 可保留 Git 默认消息。
- PR 标题和描述用中文，按 [.github/pull_request_template.md](.github/pull_request_template.md) 的五段式结构写明改动、验证结果与审阅导航（起草或更新 PR 描述时使用项目技能 `moelian-pr`）。`main` 只通过 PR 合并。`sit` 无需 PR 验证，仅管理员可直接 push。`pnpm install` 会通过 `prepare` 自动激活 Lefthook（`pre-commit` 与中文 `commit-msg`）；钩子配置和贡献流程见 [CONTRIBUTING.md](CONTRIBUTING.md)。
- 产品定位见 [PRODUCT.md](PRODUCT.md)，工程经验和排查流程见 [docs/engineering/](docs/engineering/)。修改业务口径时同步更新文档。
