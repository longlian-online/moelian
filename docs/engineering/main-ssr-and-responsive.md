# 主站 SSR 契约、分层渲染缓存与视口响应式规范

本文沉淀 `@moelian/main`（Nuxt 4 + Vue 3 + Vuetify 4 + oRPC v2）在生产态分层渲染、SWR 缓存治理、错误处理与多端适配中的五项底层契约及对应静态门禁，防止缓存失效或污染、404 错报 503、客户端水合噪声、窄视口塌陷与浮层遮挡在后续迭代中复发。

## 一、oRPC v2 → Nuxt `useAsyncData` 错误保真边界

### 问题机理

oRPC v2 的 `ORPCError` 不自带 `.status` 或 `.statusCode`（HTTP 状态仅存在于 `cause: ResponseError` 或由 `code` 派生）。当 `useAsyncData` 捕获未处理的 `ORPCError` 时，Nuxt 4.7 在生产态 SSR 会将非受信任的异常脱敏为 `500 Internal Server Error`，经 `h3.createError` 与 `NuxtError.toJSON()` 序列化进 `__NUXT_DATA__._errors` 后，`cause` 与 `ORPCError.code` 全部丢失，导致下游 `getWorkDetailStatus` 将「资源不存在（404）」误判为「服务不可用（503）」。

### 强制契约

- 主站所有业务请求必须经由 [usePublicApi.ts](../../apps/main/app/composables/usePublicApi.ts) 发起（由 `moelian/main-ssr-safety` 禁止在其他文件直接构造 `OpenAPILink` / `createORPCClient`）。
- `createPublicApiClient` 在 `OpenAPILink` 顶层 `interceptors` 中处理错误保真：客户端分支对抛出的 `ORPCError` / `ResponseError` 补齐不可枚举属性 `statusCode`（取自 `extractOrpcErrorStatus(error)`），保留 `ORPCError.data` 与 `instanceof ORPCError` 语义；服务端分支对 `404` 显式包装为受信任的 `createError({ statusCode: 404, statusMessage: 'Not Found' })`，避免被 Nuxt 生产态脱敏为 `500`，同时让 `409` / `5xx` 继续归入 `503` 降级路径。
- 相关单元测试须显式覆盖客户端序列化回环与服务端 `404` 受信任包装两条路径。

## 二、动态路由参数校验与语义化 HTTP 状态码

### 问题机理

Nuxt 4 内置的 `definePageMeta({ validate })` 中间件在校验失败时会返回 `createError({ fatal: import.meta.client, status: 404 })`；客户端水合初始化阶段再次执行路由校验并抛错，会在生产控制台输出两条 `[NUXT_E1005]`，同时将用户切到无顶栏/无搜索框的裸 `error.vue`。若漏做校验（如直接 `Number(route.params.tagId)`），非法路径会静默返回 `HTTP 200`。

### 强制契约

- **禁用 `definePageMeta({ validate })`**（`moelian/main-ssr-safety` 强制拦截）。
- **入口统一 Zod 校验**（`moelian/main-ssr-safety` 强制拦截）：所有动态路由页面（`apps/main/app/pages/**/[*]*.vue` 及 `[param]/index.vue`）必须在页面入口导入 `@moelian/contracts/public` 导出的 `*ParamsSchema`（如 `PublicWorkIdParamsSchema`、`PublicChapterIdParamsSchema`、`PublicTagIdParamsSchema`）并调用 `safeParse` 转换。
- **语义化状态码与同构 404 承接**：
  - 参数非法时通过 `immediate: validId.value` 阻断无意义 API 请求。
  - L1 公开动态页（`/manga/[id]`、`/novel/[id]`、`/classify/[tagId]`）遇到参数非法、上游返回 `404` 或 `contentType` 与路由不匹配时，SSR 阶段调用 `setResponseStatus(requestEvent, 404)`，SEO 输出 `robots: 'noindex, follow'`，并在默认布局内渲染 `<NotFoundState />`；上游超时、`409 RESOURCE_NOT_READY` 或 `5xx` 时全部 L1 页面（含 `/manga`、`/novel`、`/classify`）均返回真实 HTTP `503` 与 `<NetworkErrorState />`。
  - L2 CSR 章节页（`/manga/chapter/[id]`、`/novel/chapter/[id]`）同样在入口执行 `PublicChapterIdParamsSchema.safeParse`，由客户端识别非法/不存在/跨类型章节并渲染 `<NotFoundState />` 或 `<NetworkErrorState />`。

## 三、设备无关 SSR 与零水合视口响应式契约

### 问题机理

「设备能力（UA 特征）」与「视口排版几何（窗口宽度）」是两个正交维度；同时 L1 SWR 缓存面向全站访客共享同一份公共 HTML，服务端不能依据 `User-Agent` 拆分输出不同 DOM，否则会造成桌面与移动端串页、横向溢出或水合冲突。

### 强制契约

- 统一使用 [useDevice.ts](../../apps/main/app/composables/useDevice.ts) 暴露的只读响应式 `Ref<boolean>`（`isMobile`），单一断点由 `MOBILE_VIEWPORT_MEDIA_QUERY`（`(max-width: 760px)`）集中定义；主站前端全量禁止调用 `useRequestHeaders`（`moelian/main-ssr-safety` 强制拦截）。
- **CSS 优先 + 两段式客户端接管**：
  1. SSR 阶段与客户端首轮水合期间，`isMobile` 与 `useSafariBook3dWorkaround()` 均恒定为 `false`（零 UA 依赖），确保同一份 L1 HTML 可在桌面端与移动端安全共享且零 hydration mismatch；桌面/移动端视觉排版（顶栏高度、底部导航显隐、详情卡片、书架 2 列首帧网格与分类筛选栏）统一由 `@media (max-width: 760px)` / `@media (min-width: 761px)` 在首帧生效。
  2. 客户端水合完全结束后，由 [viewport.client.ts](../../apps/main/app/plugins/viewport.client.ts) 在 `app:suspense:resolve`（以及无 Suspense 页面的 `app:mounted && !nuxtApp.isHydrating` 兜底）绑定单例 `window.matchMedia(MOBILE_VIEWPORT_MEDIA_QUERY)` 并同步 `syncSafariBook3dWorkaround()`；无服务端 payload 的 L2 CSR 页面首帧直接读取实时 `matchMedia` 与 `navigator.userAgent`。
- 禁止在页面或组件脚本中散落 `(min|max)-width` 类 `matchMedia` 监听（`moelian/main-ssr-safety` 强制拦截；`(prefers-reduced-motion: reduce)`、`(hover: hover)` 等能力查询除外）。
- 窄视口下漫画阅读器强制按 `doublePageActive = pageLayout && !isMobile` 安全降级为单页阅读，不覆盖用户持久化在 `settingsStore` 中的桌面端偏好；小说阅读器通过 `watch(isMobile, ..., { immediate: true })` 动态装卸桌面端 `window` 滚动监听。

## 四、页面分层渲染与 SWR 缓存契约

全站收敛为 **L1 SWR + L2 CSR** 两层渲染架构，不做构建期 SSG，确保 Docker 镜像一次构建后全部业务配置均在运行期注入生效。

- **页面级显式声明（SSOT）**：[nuxt.config.ts](../../apps/main/nuxt.config.ts) 开启 `experimental.inlineRouteRules: true`，`apps/main/app/pages/` 下全部页面必须在页内调用静态字面量 `defineRouteRules(...)`（`moelian/main-ssr-safety` 强制拦截缺省或非静态传参）：
  - **L1 SWR（6 个公开 SEO 页 + 2 个 SEO 协议端点）**：`/manga`、`/novel` 为 `maxAge: 180, staleMaxAge: 3600`；`/manga/[id]`、`/novel/[id]`、`/classify`、`/classify/[tagId]` 为 `maxAge: 600, staleMaxAge: 3600`；`/robots.txt`、`/sitemap.xml` 在 `nuxt.config.ts` 中配置 `maxAge: 3600, staleMaxAge: 86400`。
  - **L2 CSR（6 个阅读器与功能交互页）**：`/manga/chapter/[id]`、`/novel/chapter/[id]`、`/search`、`/shelf`、`/setting`、`/contact` 声明 `ssr: false`，输出 `Cache-Control: public, max-age=0, s-maxage=300` 与 `X-Robots-Tag: noindex, follow`，同时在页面 `useSeoMeta` 固定 `robots: 'noindex, follow'`。
  - **全站静态资源与重定向缓存头**：统一由 `nuxt.config.ts#routeRules` 声明——`/_nuxt/**` 为 1 年 `immutable`；静态子目录（`/bookmarks/**`、`/themes/**`、`/icons/**`、`/fonts/**`、`/community/**`）及根目录 9 个静态文件（受 `radix3` 限制精确枚举）为 30 天（`public, max-age=2592000`）；`/manifest.json`、`/`（301）与 `/apple-touch-icon.png`（301）为 1 天（`public, max-age=86400`）。
- **零 `Set-Cookie` 与访客偏好客户端叠加**：L1 公开页 SSR 阶段禁止读取或写入访客 Cookie（`useSiteTheme`、`useReaderTheme`、`useSettingsStore` 在 SSR 使用确定性默认值，仅在客户端由 [client-preferences.client.ts](../../apps/main/app/plugins/client-preferences.client.ts) 于水合后只读同步并在用户变更时写回原同名 Cookie；`moelian/main-ssr-safety` 限制 `useCookie` 仅限白名单持久化模块）。站点公开源统一经 [useSiteOrigin.ts](../../apps/main/app/composables/useSiteOrigin.ts) 解析，避免内网回源地址固化进公共缓存。
- **无参规范键与异常防污染守卫**：
  - [swr-cache.ts](../../apps/main/server/plugins/swr-cache.ts) 在 `request` 钩子中对命中 `getRouteRules(event).cache` 的 `GET`/`HEAD` 请求剥离 Query，实现无参缓存键归一化与 SSR 无参渲染；同时在 `render:response` 钩子中对所有 `statusCode >= 400` 响应强制写入 `Cache-Control: no-store`，阻止 Nitro 在 `404`/`503` 响应上附带 `s-maxage` 污染前置 CDN。
  - 聚合页（`BookshelfHome.vue`、`classify/[tagId].vue`）与顶栏搜索框（`BaseNav.vue`）通过 [useHydratedRouteQuery.ts](../../apps/main/app/composables/useHydratedRouteQuery.ts) 在 SSR 与首轮水合期间保持空 Query，挂载后平滑接管筛选并切换 `robots: 'noindex, follow'`；[robots.txt.ts](../../apps/main/server/routes/robots.txt.ts) 屏蔽交互页与带筛选参数链接。
- **有界内存缓存存储**：`nuxt.config.ts` 将 `nitro.storage.cache` 绑定至 `unstorage` 内置纯 JS `lru-cache` 驱动（`max: 500`、`maxSize: 64 MiB`、`maxEntrySize: 4 MiB`），严禁复用 `apps/api` 的公用业务 Redis，同时保持 `pnpm dev` 开发态与 EdgeOne Makers 运行时兼容。

## 五、浮层与元信息契约

- **非阻塞全局 `useTip()`**：[Tip.vue](../../apps/main/app/components/common/Tip.vue) 中的 `<VSnackbar>` 脱离导航栏 `--v-layout-top` 偏移并贴顶显示，正文区域设 `pointer-events: none`（仅关闭按钮保留 `pointer-events: auto`），避免遮挡居中弹窗顶栏按钮，也避免鼠标停留在原点击位导致 Vuetify 悬停暂停倒计时。
- **站名与 PWA Meta 单一真源**：页面标题后缀统一引用 [siteMeta.ts](../../apps/main/app/utils/siteMeta.ts) 的 `siteMeta.name`（不硬编码旧站名）；[nuxt.config.ts](../../apps/main/nuxt.config.ts) 同时声明 `mobile-web-app-capable` 与 `apple-mobile-web-app-capable`，保证生产控制台零废弃警告。

## 静态门禁与生产态验收

- **Oxlint 门禁**：`moelian/main-ssr-safety`（[main-ssr-safety.mts](../../lint/rules/main-ssr-safety.mts)，单测与 CLI 集成测试见 [main-ssr-rules.spec.ts](../../tests/lint/main-ssr-rules.spec.ts)），在 `pnpm check` 中对 `apps/main/app/**/*.{ts,vue}` 全量生效，覆盖：`defineRouteRules` 强制静态声明、禁用 `useRequestHeaders`、白名单外禁用 `useCookie`、禁用 `definePageMeta({ validate })`、动态页 `*ParamsSchema` 校验、禁止直接构造 oRPC 客户端与禁止散落 width 类 `matchMedia`。
- **生产态验收标尺**：改动渲染规则、缓存守卫、SSR 数据流或响应式骨架后，执行 `pnpm build:main` 并以 `NODE_ENV=production node apps/main/.output/server/index.mjs` 启动真实 Node 服务验证：
  1. **L1 SWR 与零 `Set-Cookie`**：连续访问 `/manga`、`/manga?utm_source=test`、`/manga?tags=校园` 仅触发 1 次上游请求，返回 `HTTP 200`、`Cache-Control: s-maxage=180, stale-while-revalidate=3600`、`ETag` 且零 `Set-Cookie`；详情/分类页为 `s-maxage=600, stale-while-revalidate=3600`；`/robots.txt`、`/sitemap.xml` 为 `s-maxage=3600, stale-while-revalidate=86400`；
  2. **L1 异常与 404 防污染**：`/manga/abc`、`/manga/999999`、`/novel/999999`、`/classify/abc`、`/classify/999999` 与跨类型作品 ID 全部返回 `HTTP 404` + `Cache-Control: no-store` 且不进缓存、零 `[NUXT_E1005]`；上游故障时全部 L1 页面返回 `HTTP 503` + `Cache-Control: no-store`，上游恢复后立即恢复 `200`；
  3. **L2 CSR 外壳与静态资源头**：冷访 6 个 L2 CSR 页（含漫画/小说章节页）零服务端上游请求，返回 SPA 外壳 `HTTP 200` + `Cache-Control: public, max-age=0, s-maxage=300` + `X-Robots-Tag: noindex, follow`，章节非法/不存在时在浏览器内渲染 `<NotFoundState />`；静态资源与 301 重定向响应头与 `nuxt.config.ts#routeRules` 一致；
  4. **双端渲染与零水合警告**：桌面宽屏（`1440×900`）、桌面窄屏（`390×844`）与移动设备模拟（`390×844`）下，访问 L1（含带 `?tags=` / `?key=` 直达）与 L2 页面零横向溢出、零 Vue 水合警告、零浏览器控制台警告；分享弹窗触发 `useTip()` 后顶栏按钮可连续点击且提示条按时自动消失。
