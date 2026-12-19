# 主站 SSR 契约、错误处理与视口响应式规范

本文沉淀 `@moelian/main`（Nuxt 4 + Vue 3 + Vuetify 4 + oRPC v2）在生产态 SSR 与多端适配中的四项底层契约及对应静态门禁，防止 404 错报 503、客户端水合噪声、窄视口塌陷与浮层遮挡在后续迭代中复发。

## 一、oRPC v2 → Nuxt `useAsyncData` 错误保真边界

### 问题机理

oRPC v2 的 `ORPCError` 不再自带 `.status` 或 `.statusCode`（HTTP 状态仅存在于 `cause: ResponseError` 或由 `code` 派生）。当 `useAsyncData` 捕获未处理的 `ORPCError` 时，Nuxt 会将其交给 `h3.createError(error)` 包装为 `NuxtError`，再经 `toJSON()` 序列化进 `__NUXT_DATA__._errors`：

- `h3.createError` 仅读取 `statusCode` / `status`，缺失时一律回退为 `500`。
- `NuxtError.toJSON()` 仅序列化 `message`、`statusCode`、`statusMessage`、`data`，`cause` 与 `ORPCError.code` 在 SSR → 客户端跨界后全部丢失。
- 下游 `getWorkDetailStatus` 因此将所有「资源不存在（404）」误判为「服务不可用（503）」，既破坏 SEO 又向用户误报网络故障。

### 强制契约

- 主站所有业务请求必须经由 [usePublicApi.ts](../../apps/main/app/composables/usePublicApi.ts) 发起（由 `moelian/main-ssr-safety` 禁止在其他文件直接构造 `OpenAPILink` / `createORPCClient`）。
- `createPublicApiClient` 在 `OpenAPILink` 顶层 `interceptors` 中对所有抛出的 `ORPCError` / `ResponseError` 补齐不可枚举属性 `statusCode`（取自 `extractOrpcErrorStatus(error)`），不改动 `ORPCError.data` 与 `instanceof ORPCError` 语义。
- 相关单元测试须显式覆盖「`ORPCError` 经过 `statusCode` + JSON 序列化回环后仍可识别 `404` / `409` → `503`」路径，避免只测未包装对象导致的假绿。

## 二、动态路由参数校验与语义化 HTTP 状态码

### 问题机理

Nuxt 4 内置的 `definePageMeta({ validate })` 中间件在校验失败时会返回 `createError({ fatal: import.meta.client, status: 404 })`；客户端水合初始化阶段再次执行路由校验并抛错，会在生产控制台输出两条 `[NUXT_E1005]`，同时将用户切到无顶栏/无搜索框的裸 `error.vue`。若漏做校验（如直接 `Number(route.params.tagId)`），非法路径会静默返回 `HTTP 200`。

### 强制契约

- **禁用 `definePageMeta({ validate })`**（`moelian/main-ssr-safety` 强制拦截）。
- **入口统一 Zod 校验**（`moelian/main-ssr-safety` 强制拦截）：所有动态路由页面（`apps/main/app/pages/**/[*]*.vue` 及 `[param]/index.vue`）必须在页面入口导入 `@moelian/contracts/public` 导出的 `*ParamsSchema`（如 `PublicWorkIdParamsSchema`、`PublicChapterIdParamsSchema`、`PublicTagIdParamsSchema`）并调用 `safeParse` 转换。
- **语义化状态码与同构 404 承接**：
  - 参数非法时通过 `immediate: validId.value` 阻断无意义 API 请求。
  - 参数非法、上游返回 `404`、或资源 `contentType` 与当前路由类型不匹配（如 `/manga/<小说ID>`、`/novel/chapter/<漫画章节ID>`）时，统一归并为 `404`：SSR 阶段调用 `setResponseStatus(requestEvent, 404)`，SEO 输出 `robots: 'noindex, follow'`，并在默认布局内渲染 `<NotFoundState />`。
  - 仅在真正的临时异常（`409 RESOURCE_NOT_READY`、`5xx`、断网）时返回 `503` 与 `<NetworkErrorState />`。

## 三、SSR 零水合冲突的视口响应式契约

### 问题机理

「设备能力（UA 特征）」与「视口排版几何（窗口宽度）」是两个正交维度。若组件直接消费基于 UA 正则的一次性布尔值决定双栏/单栏、侧边快捷栏或漫画双页渲染，在以下真实场景会出现严重挤压与横向溢出：

- iPadOS Safari（默认发送桌面 `Macintosh` UA）分屏或竖屏浏览；
- 桌面浏览器缩窄窗口或分屏阅读；
- 桌面端开启双页模式后在窄视口续读。

### 强制契约

- 统一使用 [useDevice.ts](../../apps/main/app/composables/useDevice.ts) 暴露的只读响应式 `Ref<boolean>`（`isMobile`），单一断点由 `MOBILE_VIEWPORT_MEDIA_QUERY`（`(max-width: 760px)`）集中定义。
- **两段式零水合冲突策略**：
  1. SSR 阶段与客户端首轮水合期间，通过请求隔离的 `useState` 保持 UA 启发式预测值，确保服务端 HTML 与客户端首帧 DOM 100% 一致（零 hydration mismatch）。
  2. 客户端水合完全结束后，由 [viewport.client.ts](../../apps/main/app/plugins/viewport.client.ts) 在 `app:suspense:resolve`（以及无 Suspense 页面的 `app:mounted && !nuxtApp.isHydrating` 兜底）挂钩单例 `window.matchMedia(MOBILE_VIEWPORT_MEDIA_QUERY)` 接管 `isMobile`，随窗口缩放与旋转实时响应。注意不可在 `app:mounted` 中无条件翻转状态——Nuxt 4 的异步 `<script setup>` 页面包裹在 `<Suspense>` 内，`app:mounted` 触发时水合尚未完成，提前改写共享 `useState` 会触发水合冲突。
- 禁止在页面或组件脚本中散落 `(min|max)-width` 类 `matchMedia` 监听（`moelian/main-ssr-safety` 强制拦截；`(prefers-reduced-motion: reduce)`、`(hover: hover)` 等能力查询除外）。
- 窄视口下漫画阅读器强制按 `doublePageActive = pageLayout && !isMobile` 安全降级为单页阅读，不覆盖用户持久化在 `settingsStore` 中的桌面端偏好；小说阅读器通过 `watch(isMobile, ..., { immediate: true })` 动态装卸桌面端 `window` 滚动监听。

## 四、浮层与元信息契约

- **非阻塞全局 `useTip()`**：[Tip.vue](../../apps/main/app/components/common/Tip.vue) 中的 `<VSnackbar>` 脱离导航栏 `--v-layout-top` 偏移并贴顶显示，正文区域设 `pointer-events: none`（仅关闭按钮保留 `pointer-events: auto`），避免遮挡居中弹窗顶栏按钮，也避免鼠标停留在原点击位导致 Vuetify 悬停暂停倒计时。
- **站名与 PWA Meta 单一真源**：页面标题后缀统一引用 [siteMeta.ts](../../apps/main/app/utils/siteMeta.ts) 的 `siteMeta.name`（不硬编码旧站名）；[nuxt.config.ts](../../apps/main/nuxt.config.ts) 同时声明 `mobile-web-app-capable` 与 `apple-mobile-web-app-capable`，保证生产控制台零废弃警告。

## 静态门禁与生产态验收

- **Oxlint 门禁**：`moelian/main-ssr-safety`（[main-ssr-safety.mts](../../lint/rules/main-ssr-safety.mts)，单测与 CLI 集成测试见 [main-ssr-rules.spec.ts](../../tests/lint/main-ssr-rules.spec.ts)），在 `pnpm check` 中对 `apps/main/app/**/*.{ts,vue}` 全量生效。
- **生产态验收标尺**：改动 SSR 数据流、路由校验或响应式骨架后，执行 `pnpm build:main` 并以 `NODE_ENV=production node apps/main/.output/server/index.mjs` 启动真实 Node 服务验证：
  1. 非法 ID（`/manga/abc`、`/novel/abc`、`/classify/abc`）、不存在 ID（`/manga/999999`、`/novel/999999`、`/manga/chapter/999999`、`/novel/chapter/999999`、`/classify/999999`）与跨类型 ID（`/manga/<小说ID>`、`/novel/chapter/<漫画章节ID>`）全部返回 `HTTP 404` 且零 `[NUXT_E1005]`；
  2. 桌面宽屏（`1440×900`）、桌面窄屏（`390×844`）与真实移动端 UA（`390×844`）全路由零横向溢出、零水合警告、零浏览器控制台警告；
  3. 分享弹窗触发 `useTip()` 后，顶栏按钮仍可立即连续点击且提示条按时自动消失。
