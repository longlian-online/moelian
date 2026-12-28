# 公开阅读主站契约（`@moelian/main`）

改动公开阅读主站（Nuxt 4 + Vue 3 + Vuetify 4 + Pinia 4 + `@nuxt/icon` SSR）页面、组件、阅读器、composable 或 SEO 路由前读本文件。

## 专题路由

- [main-ui-guidelines.md](../engineering/main-ui-guidelines.md) — 设计或调整主站按钮层级、空态/引导页、加载态/骨架屏原语、桌面/移动端选择交互或滚动条/浮层锁滚稳定性之前
- [main-ssr-and-responsive.md](../engineering/main-ssr-and-responsive.md) — 改动页面分层渲染（`routeRules` SWR / CSR）、缓存守卫、SSR 错误状态传递、动态路由 Zod 参数校验、`useDevice` 零水合断点、首屏响应式布局、浏览器状态与存储分层（Cookie / `localStorage` / `sessionStorage` / Pinia 持久化）或全局 `useTip()` 浮层之前
- [user-accounts.md](../engineering/user-accounts.md) — 改动主站读者账号弹窗、会话恢复、`useUserApi()` 或开发态 `/api` Cookie 代理之前
- [nuxt-ui-review](../../.agents/skills/nuxt-ui-review/SKILL.md) — 审查主站 UI 重写、组件/样式复用、composable 抽取或 SSR 水合风险时

## 目录职责与路由边界

- 源码统一位于 `apps/main/app/`（Nuxt 4 `srcDir`，`~` / `@` 指向 `apps/main/app/`，`~~` / `@@` 指向 `apps/main/` 根目录）：
  - `app/pages/`：文件路由入口（启用 `experimental.typedPages: true`，禁用构建期 `prerender`、`payloadExtraction` 与内置 `checkOutdatedBuildInterval`），全部页面须在 [nuxt.config.ts](../../apps/main/nuxt.config.ts) `routeRules` 中显式归位为 L1 SWR 或 L2 CSR（由 [main-route-rules.spec.ts](../../tests/lint/main-route-rules.spec.ts) 门禁强制全覆盖），负责参数校验、页面元信息（`PageMeta` 强类型扩展）、数据组装与布局选择（普通页 `default.vue`、沉浸式阅读页 `reader.vue`）；
  - `app/components/`：复用组件；`nuxt.config.ts` 设置 `components.pathPrefix: false`，新增组件名须在 `apps/main` 全域唯一；
  - `app/composables/`：组合逻辑；`app/stores/`：跨页 Pinia 状态；`app/assets/`：全站 UI 素材（`css/` 全局 `@layer vuetify-core.reset` 补丁与布局壳层样式，以及 `images/`、`bookmarks/`、`themes/`、`community/`、`fonts/` 等经 Vite 内容哈希打包并走 Nuxt 内置 `/_nuxt/**` 1 年 `immutable` 缓存的应用素材）；`app/layouts/`、`app/plugins/`、`app/types/`、`app/utils/` 分别放布局、插件、纯前端类型与跨全站纯辅助函数；`app/lib/` 放非自动导入的内部基础设施与域私有模块（显式 `import`）；`public/` 仅保留外部协议要求固定 URL 的文件（`favicon.ico`、`manifest.json`、`icons/`）。
- `apps/main/shared/`（`#shared/*`）存放 `app/` 与 `server/` 共用的纯同构常量与工具（`shared/constants/vuetify-icons.ts`、`shared/utils/` 与 `shared/seo/` 站点元信息、可收录规则、作品摘要脱敏及 OG 卡片契约），禁止导入前端或服务端模块。
- `apps/main/server/` 仅保留无 DB 的轻量服务端模块：SEO 协议路由 `routes/{robots.txt,sitemap.xml,feed.xml}.ts`（复用 `utils/public-api-client.ts` 消费 `@moelian/contracts/public` 并带 5s 超时、复用 `utils/xml.ts` 清洗非法 XML 字符，响应缓存头统一交由 `nuxt.config.ts#routeRules` 输出）、构建版本探测路由 `routes/version.json.ts`（`no-store`，配合 `app/plugins/version-check.client.ts` 实现无定时器切页无感升级）、`middleware/og-guard.ts`（按白名单拦截 `/_og/**` 非 `.png`、超长路径与危险参数）、`plugins/site-config-bridge.ts`（将 `NUXT_PUBLIC_SITE_URL` 桥接至 `nuxt-site-config` 并钉死 `siteConfigNitroOrigin`）及 `plugins/swr-cache.ts`（L1 规范路径归一化、显式豁免 `/_og/` 前缀、L1 SWR 补齐浏览器侧 `max-age=0`、`statusCode >= 400` 强制 `no-store`）。
- 主站不含 `/admin`、`/login` 或 `/account` 页面路由（直接访问返回 `404`），读者账号交互统一承载于全局弹窗 `UserAccountDialog.vue`。

## Vue 3、Nuxt 4 自动导入与 SSR 纪律

- **SFC 规范**：使用 Vue Composition API 与 `<script setup lang="ts">`，顶层块顺序统一为 `<script>` → `<template>` → `<style>`；模板中全部 Vue 组件标签（含自研组件、Nuxt/Vue 内置组件与 Vuetify 组件，如 `<VBtn>`、`<VDialog>`、`<NuxtLink>`）全量统一 `PascalCase`（由 [lint/vue.mts](../../lint/vue.mts) 中 `vize/vue/component-name-in-template-casing` 强制门禁），模板 Props 与事件监听统一 `kebab-case`。
- **自动导入边界**：直接使用 Nuxt 4 自动导入——包括 Vue API/内置类型、Nuxt 组合式函数（不手写 `#imports` 或 `#app` 值导入）、Pinia（`@pinia/nuxt`）、Vuetify 模板组件与组合式函数（`prefixComposables: 'auto'`，如 `useTheme` / `useGoTo` / `useDisplay`，仅同名冲突项如 `useVLayout` 带前缀）、`app/components/` 及顶层 `app/{composables,stores,utils}`；图标统一通过 `@nuxt/icon` 静态打包（`mdi:*`）并经 `app/plugins/vuetify-icons.ts` 桥接 Vuetify `IconSet`；`app/lib/` 内部模块、`#shared/*`、`#components` 动态组件引用、第三方依赖与 `import type`（含 `~/types/*` 与 `@moelian/contracts/*`）均须显式导入。
- **数据请求唯一入口**：全部公开数据经 `usePublicApi()`（`apps/main/app/composables/usePublicApi.ts`，基于 `@orpc/openapi/fetch` 与 `@moelian/contracts/public`，自动区分 SSR `apiInternalBaseUrl` 与浏览器 `public.apiBaseUrl`，固定 `credentials: 'omit'`）调用 `apps/api`；读者账号与私有数据经 `useUserApi()`（`apps/main/app/composables/useUserApi.ts`，消费 `@moelian/contracts/user`，仅限客户端调用并按端点自动附带 `credentials: 'include'`，严禁在 SSR 阶段调用）。页面首屏与 SSR 数据使用 `useAsyncData` + `usePublicApi()`，用户操作触发的一次性请求直接调用对应 API 客户端。
- **SSR 确定性、可缓存性与零 Cookie 前端**：局部状态留在组件或 composable，避免跨 SSR 请求共享模块顶层可变状态。主站前端全面禁止 `useCookie` 与 `Path=/` Cookie（认证会话仅由后端 `apps/api` 签发 `HttpOnly` + `Path=/user`），L1 公开页 SSR 不读取 `User-Agent` 且零 `Set-Cookie`；访客 UI 偏好统一落入 `localStorage`（全局偏好收口至 `useSettingsStore` + `pinia-persist.client.ts`），与登录态、视口状态均在客户端水合后同步；浏览器专属 API（`window`、`document`、`localStorage`、Canvas 等）放入 `onMounted`、`.client` 文件、`import.meta.client` 分支或 `<ClientOnly>`，并为 SSR 保留稳定占位。
- **SEO 元信息唯一入口**：页面与组件统一调用 `usePageSeo` / `useWorkSeo` / `useClassifySeo`（`apps/main/app/composables/usePageSeo.ts`）声明标题、描述、canonical、Open Graph、动态 OG 卡片与 JSON-LD，禁止在页面或组件中裸调或导入 `useSeoMeta` / `useServerSeoMeta`（由 `moelian/main-ssr-safety` 强制拦截，细节见 [main-ssr-and-responsive.md](../engineering/main-ssr-and-responsive.md)）。
- **路由与参数校验**：动态路由参数必须在入口用 `@moelian/contracts/public` 导出的 `*ParamsSchema` 校验转换（禁用 `definePageMeta({ validate })`，细节见 [main-ssr-and-responsive.md](../engineering/main-ssr-and-responsive.md)）。
- **站内导航**：页面入口、列表项等用户可见导航优先使用 `<NuxtLink>`，保留真实 `<a>` 语义、SSR 可发现性与新标签页打开能力；命令式跳转统一使用 `navigateTo`。事件回调中允许使用 `router.push` / `router.replace`；但 SSR 阶段会执行的代码（setup 顶层、服务端中间件、SSR 期间立即执行的 watcher）禁止直接调用 `router.push` / `router.replace`——此时没有浏览器路由环境——必须使用 `navigateTo`。`useRoute` / `useRouter` 可在 setup 中安全调用。

## 界面反馈与阅读器验收

- **统一即时反馈与单例提示**：保存成功、操作失败等反馈统一用 `useTip()`（自动导入 composable），替代浏览器 `alert()`、Vuetify `<VAlert>` 或自定义 toast；桌面端悬浮提示与右键复制统一复用 `useGlobalTooltip()`（全站单例 `<GlobalTooltip />`），禁止使用全局指令创建多实例 `<VTooltip>`。
- **低文本密度**：沿用站点主题与 Vuetify 组件，省略重复副标题与说明横幅；单指标口径放在指标旁。
- **核心功能入口**：
  - 漫画阅读器：`apps/main/app/pages/manga/chapter/[id].vue` 与 `apps/main/app/components/manga/`（L2 CSR，经通用预加载内核 `apps/main/app/lib/reader/`、`useReaderPreloadPolicy`、`useReaderImageLoader` 与 `MangaPageImage.vue` 统一调度上下滚动/左右翻页自适应预加载与宽高比占位，避免依赖 `<VImg>` 零边距懒加载）；
  - 小说阅读器：`apps/main/app/pages/novel/chapter/[id].vue` 与 `apps/main/app/components/novel/`（L2 CSR，消费 `novel.blocks` 客户端渲染，复用 `apps/main/app/lib/reader/` 与 `apps/main/app/lib/novel/illustration-tracking.ts`、`NovelIllustrationImage.vue` 实现桌面 `window` / 移动 `[data-novel-scroll]` 双宿主插画空间预加载、0-CLS 占位、老章正文锚点滚动补偿与章末下一话预取）；
  - 独立搜索页：`apps/main/app/pages/search.vue`。
- **页面验收范围**：核对桌面与移动端布局、加载、空数据、异常、刷新、站内导航与控制台水合警告；改动阅读器时按影响范围验证 RTL、单双页、条漫、小说滚动、缩放、键盘与触屏交互及进度恢复。
