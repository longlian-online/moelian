# 主站 SSR 契约、分层渲染缓存与视口响应式规范

本文沉淀 `@moelian/main`（Nuxt 4 + Vue 3 + Vuetify 4 + oRPC v2）在生产态分层渲染、SWR 缓存治理、错误处理、多端适配与浏览器状态存储中的六项底层契约及对应静态门禁，防止缓存失效或污染、404 错报 503、客户端水合噪声、窄视口塌陷与浮层遮挡在后续迭代中复发。

## 一、oRPC v2 → Nuxt `useAsyncData` 错误保真边界

### 问题机理

oRPC v2 的 `ORPCError` 不自带 `.status` 或 `.statusCode`（HTTP 状态仅存在于 `cause: ResponseError` 或由 `code` 派生）。当 `useAsyncData` 捕获未处理的 `ORPCError` 时，Nuxt 4.7 在生产态 SSR 会将非受信任的异常脱敏为 `500 Internal Server Error`，经 `h3.createError` 与 `NuxtError.toJSON()` 序列化进 `__NUXT_DATA__._errors` 后，`cause` 与 `ORPCError.code` 全部丢失，导致下游 `getWorkDetailStatus` 将「资源不存在（404）」误判为「服务不可用（503）」。

### 强制契约

- 主站所有业务请求必须经由 [usePublicApi.ts](../../apps/main/app/composables/usePublicApi.ts) 发起（由 `moelian/main-ssr-safety` 禁止在其他文件直接构造 `OpenAPILink` / `createORPCClient`）。
- `createPublicApiClient` 在 `OpenAPILink` 顶层 `interceptors` 中处理错误保真：客户端分支对抛出的 `ORPCError` / `ResponseError` 补齐不可枚举属性 `statusCode`（取自 `extractOrpcErrorStatus(error)`），保留 `ORPCError.data` 与 `instanceof ORPCError` 语义；服务端分支对 `404` 显式包装为受信任的 `createError({ statusCode: 404, statusMessage: 'Not Found' })`，避免被 Nuxt 生产态脱敏为 `500`，同时让 `409` / `5xx` 继续归入 `503` 降级路径。
- 相关单元测试须显式覆盖客户端序列化回环与服务端 `404` / `409` / `500` 分流两条路径。

## 二、动态路由参数校验与语义化 HTTP 状态码

### 问题机理

Nuxt 4 内置的 `definePageMeta({ validate })` 中间件在校验失败时会返回 `createError({ fatal: import.meta.client, status: 404 })`；客户端水合初始化阶段再次执行路由校验并抛错，会在生产控制台输出两条 `[NUXT_E1005]`。若漏做校验（如直接 `Number(route.params.tagId)`）或在页面里吞掉主数据错误，非法路径或上游故障页会静默返回 `HTTP 200`，造成 Soft 404 与 SWR 缓存投毒。

### 强制契约

- **禁用 `definePageMeta({ validate })` 与页面内手写 `setResponseStatus`**：动态路由页面入口统一导入 `@moelian/contracts/public` 导出的 `*ParamsSchema` 并调用 `safeParse` 校验转换（由 `moelian/main-ssr-safety` 强制拦截）。
- **三层错误归属与 Nuxt 原生错误边界**：
  - **L1 公开页主数据失败（网页级错误）**：参数非法、`404` 或 `contentType` 与路由不匹配时，以及上游超时、`409 RESOURCE_NOT_READY` 或 `5xx` 时，统一通过 `showError(createError({ status: 404 | 503, statusText, message }))` 交由全站唯一错误边界 [error.vue](../../apps/main/app/error.vue) 原子绑定 HTTP 状态码与错误视图（不传 `fatal: true`，避免普通 `404` 污染服务端错误日志并保留客户端无噪声体验）。[error.vue](../../apps/main/app/error.vue) 包裹 `<NuxtLayout name="default">` 保留顶栏、搜索框与页脚，自动输出 `SEO_ROBOTS.noindex` 与对应底色，客户端路由切换由 Nuxt 自动 `clearError()`。
  - **L1 附属数据失败（局部降级）**：如详情页相关推荐拉取失败，仅在局部组件内降级处理，页面保持 `HTTP 200`。
  - **页内用户交互接口失败（交互级错误）**：收藏、头像上传、登录、表单提交、加载更多等操作报错一律留在当前页通过 `useTip()` 或内联态提示，绝不触发 `error.vue`。
  - **L2 CSR 章节页**：服务端仅吐 `200` + `X-Robots-Tag: noindex, follow` 外壳，入口同样执行 `PublicChapterIdParamsSchema.safeParse`，由客户端识别非法/不存在/跨类型章节并在阅读器内承接 `<NotFoundState />` 或 `<NetworkErrorState />`。

## 三、设备无关 SSR、CSS 驱动布局与 `useDevice` 边界契约

### 问题机理

浏览器渲染管线天然分为「首帧无脚本布局（HTML + CSS）」与「水合后脚本接管（JS）」两阶段，且「设备能力」与「视口几何」正交；同时 L1 SWR 缓存面向全站访客共享同一份公共 HTML，服务端不能依据 `User-Agent` 拆分 DOM。若在 JS 中通过 `isMobile` 切换首屏布局结构、列数分组、容器尺寸或纯样式类名，同一份 SSR HTML 在窄屏水合后必然发生 DOM 重建、图片重挂、样式覆写与累计布局偏移（CLS）。

### 强制契约

- **展示几何归 CSS（第一性原理）**：凡与视口宽度相关的列数分组、容器宽度、显隐互斥、间距与纯样式差异，一律通过 CSS（`@media (max-width: 760px)`、`display: contents`、容器查询单位与 CSS 变量）在首帧完成，禁止在 JS 中通过 `isMobile` 驱动布局结构、容器宽度或纯样式类名。
- **纯 CSS 隐藏节点零带宽浪费与装饰隔离**：桌面专属视觉元素（如桌面端书签 `<ShelfBookmark>`）保留在统一 DOM 中并由 `@media (max-width: 760px)` 隐藏时，采用 CSS `background-image` + 客户端近视口挂载后装饰图层（零 SSR `<img>`），避免窄屏首帧触发无谓下载并防止装饰图污染抓取源码；书架列表采用三档同构封面加载（前 4 张 `loading="eager"` + `fetchpriority="high"`、第 5–8 张 `loading="eager"`、第 9 张起 `loading="lazy"`），分类索引页封面声明 `loading="lazy"`，作品详情页主封面声明 `loading="eager"` 与 `fetchpriority="high"`。
- **单一断点与零 UA 水合**：`useDevice()`（[useDevice.ts](../../apps/main/app/composables/useDevice.ts)）暴露只读响应式 `Ref<boolean>`（`isMobile`），单一断点由 `MOBILE_VIEWPORT_MEDIA_QUERY`（`(max-width: 760px)`）定义；全站禁止调用 `useRequestHeaders` / `useRequestHeader` 及散落 width 类 `matchMedia`。
  1. SSR 与首轮水合期间，`isMobile` 与 `useSafariBook3dWorkaround()` 恒为 `false`（零 UA 依赖），确保同一份 L1 HTML 在双端安全共享且零 hydration mismatch；
  2. 水合后调度统一收口到 [hydration.ts](../../apps/main/app/lib/hydration.ts)（`onAfterHydration`）：SSR 页面待 `app:suspense:resolve`（及 `app:mounted && !nuxtApp.isHydrating` 兜底）后由 [viewport.client.ts](../../apps/main/app/plugins/viewport.client.ts) 绑定单例 `matchMedia` 与 `syncSafariBook3dWorkaround()`；L2 CSR 页面首帧同步接管。
- **`useDevice().isMobile` 唯一允许的四类边界**：
  1. **按需数据请求门控**：仅在窄屏拉取数据/建立订阅的组件（如 [BookshelfHome.vue](../../apps/main/app/components/common/BookshelfHome.vue) 中的 `<MobileCategoryShortcuts>`）可用 `v-if="isMobile"` 避免桌面端无谓请求，但首屏可见区必须在 CSS 中预留与渲染态等高的占位槽，保证水合挂载零 CLS；
  2. **物理能力与运行期策略**：窄屏按 `doublePageActive = pageLayout && !isMobile` 降级双页阅读（不覆写 `settingsStore`）、预加载并发预算、首帧未测容器宽度估算、悬停 Tooltip 禁用、文本溢出测量与浮层视口边界夹紧；
  3. **L2 CSR 异构交互壳与控件替换**：双端交互模型或滚动宿主完全不同的纯客户端控件（如小说阅读器桌面 `window` vs 移动 `[data-novel-scroll]`、书架桌面 `<VSelect>` vs 移动下拉抽屉、分类页移动端底部抽屉懒挂载）；
  4. **运行期事件与焦点编排**：滚动显隐阈值（`useScrollReveal`）或窄屏搜索页自动聚焦，不参与首帧盒模型高度计算。

## 四、页面分层渲染与 SWR 缓存契约

全站按页面形态收敛为 **动态 SSR（`no-store`）+ L1 SWR + L2 CSR** 分层渲染架构，不做构建期 SSG，确保 Docker 镜像一次构建后全部业务配置均在运行期注入生效。

- **全站路由与缓存头单一真源（SSOT）**：全部页面路由分层（首页 `/` 动态 SSR `no-store`、公开列表/详情 L1 SWR、交互/阅读器 L2 CSR）、服务端协议与元信息端点（自动扫描 `apps/main/server/routes/`，归位为 L1 SWR 或 `no-store`）、`public/` 协议固定文件（`favicon.ico`、`manifest.json`、`icons/**`）与 301 重定向的缓存策略统一集中声明于 [nuxt.config.ts](../../apps/main/nuxt.config.ts) `routeRules`（各具体路径、TTL 与 `Cache-Control` 以该配置文件为准）；应用 UI 素材（图片、书签、主题、二维码、字体）统一归位 `apps/main/app/assets/` 经 Vite 内容哈希构建，自动复用 Nuxt 4 内置的 `/_nuxt/**`（1 年 `immutable`）与 `/_nuxt/builds/**`（1s）缓存头，无需手写规则。由 [main-route-rules.spec.ts](../../tests/lint/main-route-rules.spec.ts) 强制校验全站页面与服务端路由 100% 显式覆盖、`public/` 仅含协议文件且零 `prerender`。
- **禁用运行时 `payloadExtraction` 与内置版本轮询**：[nuxt.config.ts](../../apps/main/nuxt.config.ts) 显式关闭 `experimental.payloadExtraction: false`（避免开启 SWR 后 Nuxt 4 自动拆分 `/.../_payload.json` 引发浏览器双倍 SSR/API 回源、HTML 与 payload 缓存脑裂及 `<NuxtLink>` 可见预取风暴）与 `experimental.checkOutdatedBuildInterval: false`（改由 [version.json.ts](../../apps/main/server/routes/version.json.ts) + [version-check.client.ts](../../apps/main/app/plugins/version-check.client.ts) 通过页面可见性切换与跨路径导航事件无定时器探测 `buildId`，并在下次跨路径 `beforeEach` 截断执行整页升级）。
- **零 Cookie 前端与偏好客户端叠加**：L1 公开页 SSR 与全站前端业务代码严禁调用 `useCookie`、严禁写入 `Path=/` Cookie，确保访客访问公开页与静态资源时零 `Cookie` 请求头、零 `Set-Cookie`，避免触发 CDN 绕过边缘缓存。访客 UI 偏好统一落入 `localStorage` 并经 [pinia-persist.client.ts](../../apps/main/app/plugins/pinia-persist.client.ts) 在水合后恢复；站点公开 Origin 统一经 [site-origin.ts](../../apps/main/shared/utils/site-origin.ts) 与 [useSiteOrigin.ts](../../apps/main/app/composables/useSiteOrigin.ts) 解析，避免内网回源地址固化进公共缓存。
- **规范缓存键、浏览器侧重校验与异常防污染守卫**：
  - [swr-cache.ts](../../apps/main/server/plugins/swr-cache.ts) 在 `request` 与 `render:before` 钩子对命中 `cache` 规则的 `GET`/`HEAD` 请求剥离 Query、去除非根尾斜杠并折为小写，实现规范键与 SSR 渲染路径双归一化，同时显式豁免 `/_og/` 前缀（避免破坏 `nuxt-og-image` 大小写敏感参数与签名）；在 `render:response`（覆盖 `/__nuxt_error` 与所有 `statusCode >= 400` 渲染）与 `beforeResponse` 钩子对错误响应强制写入 `Cache-Control: no-store`，防止 Nitro 对 `404`/`503` 附加 `s-maxage` 或 `no-cache` 污染 CDN，并在 `beforeResponse` 与 `304` 写头前守卫中为可缓存的 L1 SWR `200`/`304` 响应补齐浏览器侧 `public, max-age=0`，避免 RFC 9111 启发式本地缓存旧 HTML。
  - [robots.txt.ts](../../apps/main/server/routes/robots.txt.ts)、[sitemap.xml.ts](../../apps/main/server/routes/sitemap.xml.ts)、[feed.xml.ts](../../apps/main/server/routes/feed.xml.ts) 与 [version.json.ts](../../apps/main/server/routes/version.json.ts) 均不手写成功态 `Cache-Control`（交由 `nuxt.config.ts#routeRules` 输出），`/sitemap.xml` 与 `/feed.xml` 上游异常直接返回 `503` + `no-store` 且不泄露内网地址。
  - 聚合页与顶栏搜索框通过 [useHydratedRouteQuery.ts](../../apps/main/app/composables/useHydratedRouteQuery.ts) 在 SSR 与首轮水合期间保持空 Query，挂载后平滑接管筛选并切换 `SEO_ROBOTS.noindex`。
- **有界内存缓存存储**：[nuxt.config.ts](../../apps/main/nuxt.config.ts) 将 `nitro.storage.cache` 绑定至 `unstorage` 内置纯 JS `lru-cache` 驱动（具体条数与字节上限见配置文件），严禁复用 `apps/api` 的公用业务 Redis，同时保持 `pnpm dev` 开发态与 EdgeOne Makers 运行时兼容。

## 五、浏览器状态与存储分层契约

浏览器端所有状态按**协议成本、生命周期、可见范围与安全边界**严格划分为六层，禁止混用：

| 介质 / 层级                 | 生命周期与同步范围                                           | 是否随 HTTP 发送                | 唯一适用范围                                                                                        | 红线（铁律）                                                                                           |
| --------------------------- | ------------------------------------------------------------ | ------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **URL（Path / Query）**     | 随链接持久，跨设备可分享                                     | 是（L1 SWR 缓存键剥离 Query）   | 决定视图内容的定位与筛选条件（作品/标签 ID、`?key=`、`?tags=`）                                     | 禁止承载敏感信息或纯视觉偏好                                                                           |
| **内存（Pinia / Vue Ref）** | 单页运行期，刷新即清空；跨页事件仅经 `BroadcastChannel` 通知 | 否                              | 登录态投影（`useUserAuthStore`）、弹窗/Toast、短期服务端数据缓存、运行期交互态                      | 跨页同步仅发无落盘通知，不落本地存储                                                                   |
| **`sessionStorage`**        | 单标签页会话内（刷新保留、关页销毁，天然页签隔离）           | 否                              | 非敏感单页一次性回跳或防循环标记（当前仅 `moelian:version-reload` 按目标 `buildId` 做版本刷新冷却） | 严禁存鉴权凭据、隐私数据或跨页共享偏好                                                                 |
| **`localStorage`**          | 设备长期持久，同设备跨页可见                                 | **否（对 CDN / SSR 完全透明）** | 纯设备本地、非敏感、丢了可重建的 UI 偏好与轻状态                                                    | 严禁存鉴权 Token/隐私/权威业务数据；禁止在 SSR 或首轮水合前同步分支；读写须 `try/catch` 容错与字段校验 |
| **HTTP Cookie**             | 服务端控制有效期，同设备跨页可见                             | **是（按 `Path` 自动携带）**    | 仅限后端 `apps/api` 签发的 `HttpOnly` 认证会话凭据（`moelian_user_session` 锁 `Path=/user`）        | 严禁 `Path=/`；主站前端零豁免禁止 `useCookie`；`document.cookie` 仅豁免单一旧偏好清退模块              |
| **后端数据库（`/user/*`）** | 随账号长期持久，跨设备一致                                   | 按需经 `/user/*` 携带会话请求   | 账号资料、头像、书架/收藏、阅读历史等权威用户数据                                                   | 与 `/public/*` 物理隔离                                                                                |

### 主站 `localStorage` 收口与历史 Cookie 清退

- **全局响应式偏好单一 Store 持久化**：阅读排版、翻页方向、阅读模式、结局标签开关、小说阅读主题、季节皮肤开关与漫画新手引导已读记录统一收口至 [settings.ts](../../apps/main/app/stores/settings.ts)（单一键 `moelian:main:preferences`），通过自研零依赖插件 [pinia-persist.ts](../../apps/main/app/lib/pinia-persist.ts) 与 [pinia-persist.client.ts](../../apps/main/app/plugins/pinia-persist.client.ts) 在 `onAfterHydration` 后完成校验恢复与同步写回（`flush: 'sync'`、`detached: true`），`useSiteTheme()` 与 `useReaderTheme()` 仅派生视图与 Vuetify 副作用。
- **非全局记录不入 Pinia**：非响应式日志（[readerClassificationStorage.ts](../../apps/main/app/utils/readerClassificationStorage.ts) 最多 200 条提交去重）、单组件几何坐标（[SiteThemePullSwitch.vue](../../apps/main/app/components/layout/SiteThemePullSwitch.vue)）与移动端专属快捷分类（[useCategoryShortcuts.ts](../../apps/main/app/composables/useCategoryShortcuts.ts)）保持独立 `localStorage` 键，避免撑大 SSR Pinia 状态树。
- **一次性清退历史 `Path=/` Cookie**：[legacy-preference-cookies.ts](../../apps/main/app/lib/legacy-preference-cookies.ts) 仅针对 7 个历史偏好白名单键在客户端水合后迁入缺失字段并立即以 `max-age=0; path=/` 过期删除，确保已访问过的浏览器下一次请求即恢复零 `Cookie` 请求头（`moelian/main-ssr-safety` 将 `document.cookie` 严格锁死在此单一文件）。

### `<head>` 同步首帧引导脚本四道硬闸门（零 FOUC 契约）

> **第一性原理**：`<head>` 同步内联脚本以阻塞首帧解析换取零闪烁首帧，因此**只允许承载「共享 HTML 无法预知、决定首帧可见画布外观、可零异步同步读取、且仅靠写入 `<html>` 属性或 CSS 变量即可生效」的极轻视觉状态**。

任何状态须同时满足以下四条方可进入 [theme-boot.ts](../../apps/main/shared/utils/theme-boot.ts)（由 [nuxt.config.ts](../../apps/main/nuxt.config.ts) 通过 `app.head.script` 以 `textContent` + `tagPriority: 'critical'` 同步注入，L1 SSR 与 L2 CSR 外壳统一生效）：

1. **共享 HTML 与纯 CSS 无法预先决定**（如依赖 `localStorage` 或 `ssr: false` 壳页路径；能用 `@media` 解决的绝不进脚本）；
2. **决定首帧可见画布外观**（晚到水合后会导致肉眼明显闪白、装饰闪现或挂件瞬移）；
3. **可零异步同步读取**（`< 0.1ms` 读 `localStorage` / `location.pathname`，严禁涉及网络请求或猜 `HttpOnly` 登录态）；
4. **仅写 `<html>` CSS 钩子，不碰框架 DOM 且不与 SSR `useHead` 抢写同一属性**（例如 `html[data-site-theme]` 仅由首帧脚本 + 水合后 `onSync` 同步，避免 Unhead 接管时回弹闪烁；拉绳比例写入独立 `<style id="moelian-pull-switch-style">`，避免被 `useHead({ htmlAttrs: { style } })` 覆写）。

- **当前准入清单（仅 3 项状态 + 首屏主题双图）**：季节皮肤（`html[data-site-theme]`，驱动 [layout.css](../../apps/main/app/assets/css/layout.css) 装饰、[SiteThemePullSwitch.vue](../../apps/main/app/components/layout/SiteThemePullSwitch.vue) 红/银挂饰与 [SiteThemeImage.vue](../../apps/main/app/components/common/SiteThemeImage.vue) 纯 CSS 双图显隐）、L2 CSR 根画布底色（漫画黑底、小说/设置页 `readerTheme` 8 套底色、搜索/书架/反馈页底色，单一真源见 [theme.ts](../../apps/main/shared/constants/theme.ts)）、圣诞拉绳自定义水平位置（[SiteThemePullSwitch.vue](../../apps/main/app/components/layout/SiteThemePullSwitch.vue)）。

## 六、浮层与元信息契约

- **非阻塞全局 `useTip()`**：[Tip.vue](../../apps/main/app/components/common/Tip.vue) 中的 `<VSnackbar>` 脱离导航栏 `--v-layout-top` 偏移并贴顶显示，正文区域设 `pointer-events: none`（仅关闭按钮保留 `pointer-events: auto`），避免遮挡居中弹窗顶栏按钮，也避免鼠标停留在原点击位导致 Vuetify 悬停暂停倒计时。
- **原生四层 SEO 架构与唯一声明入口**：
  - 同构真源位于 `apps/main/shared/seo/`（站点元信息 `site-meta.ts`、规范路径与可收录规则 `indexability.ts`、过滤 `TagKind.Ending` 结局标签的作品摘要构造器 `work-metadata.ts` 与 OG 卡片契约 `og-card.ts`），前端派生与 `schema-dts` JSON-LD 构造位于 `apps/main/app/lib/seo/`；
  - 全站页面、列表/分类页、作品详情页与 [error.vue](../../apps/main/app/error.vue) 统一通过 [usePageSeo.ts](../../apps/main/app/composables/usePageSeo.ts)（`usePageSeo` / `useWorkSeo` / `useClassifySeo`）输出 `<title>`、`description`、`robots`、`canonical`、Open Graph、动态 OG 卡片与 JSON-LD `@graph`（`twitter:card` 与 `twitter:image` 在公开页由 `nuxt-og-image` 自动维护，标题与摘要遵循 Unhead 3 实践交由 `og:*` 单一承载）；其中作品页 `<meta name="description">` 输出含作者/标签/话数的完整搜索摘要，`og:description` 优先展示简介正文，`/classify` 排除无公开作品的空标签，`/classify/[tagId]` 对零公开作品标签首屏即声明 `noindex, follow`，`/robots.txt` 仅屏蔽多条件筛选参数组合并放行固定 `noindex` 页面以便爬虫读取 `X-Robots-Tag`；`moelian/main-ssr-safety` 禁止页面与组件绕过该入口直接调用或导入裸 `useSeoMeta` / `useServerSeoMeta`（仅豁免 `usePageSeo.ts` 与全局底噪 `app.vue`）。
- **动态 OG 卡片与 `/_og/**` 安全隔离**：
  - 基于 `nuxt-og-image` v7 + `@takumi-rs/core` + `@nuxt/fonts` 本地离线思源宋体 `MoelianOgSerif`（`apps/main/app/assets/fonts/`，显式 `preload: false` 严禁在普通 HTML 页全局预加载）通过统一模板 [MoelianCard.takumi.vue](../../apps/main/app/components/OgImage/MoelianCard.takumi.vue) 在运行期输出 `1200×630` PNG 卡片，生产态启用 `security.strict` + `restrictRuntimeImagesToOrigin` + `NUXT_APP_SECRET` HMAC URL 签名与独立有界 `lru-cache`（与全站 L1 SWR 缓存隔离），由 [site-config-bridge.ts](../../apps/main/server/plugins/site-config-bridge.ts) 桥接并钉死 `NUXT_PUBLIC_SITE_URL`（防 `X-Forwarded-Host` 篡改），并由 [og-guard.ts](../../apps/main/server/middleware/og-guard.ts) 按白名单校验 `.png` 扩展名、路径长度与合法参数键（非法请求返回 `400`）；
  - `nuxt.config.ts#routeRules` 为 `/_og/**` 仅下发 `x-content-type-options: nosniff` 且禁止挂 Nitro `cache` / `swr` 规则，配合 `swr-cache.ts` 前缀豁免确保 OG URL 参数与缓存控制由 `nuxt-og-image` 自身托管（由 [main-route-rules.spec.ts](../../tests/lint/main-route-rules.spec.ts) 与 `swr-cache.test.ts` 双重锁死）；
  - 作品 OG 卡片与 Image Sitemap 仅消费 Tier 1 无签名公开样式（`!cover_share`），RSS `/feed.xml` 配图指向本站 OG 解析路径 `/_og/r/<type>/<id>.png`，彻底规避第三方阅读器 `Referer` 拦截。
- **PWA Meta**：[nuxt.config.ts](../../apps/main/nuxt.config.ts) 同时声明 `mobile-web-app-capable` 与 `apple-mobile-web-app-capable`，保证生产控制台零废弃警告。

## 静态门禁与生产态验收

- **自动化门禁**：
  - Oxlint 规则 `moelian/main-ssr-safety`（[main-ssr-safety.mts](../../lint/rules/main-ssr-safety.mts)，单测见 [main-ssr-rules.spec.ts](../../tests/lint/main-ssr-rules.spec.ts)）在 `pnpm check` 中对 `apps/main/app/**/*.{ts,vue}` 生效；
  - 路由与缓存配置适应度门禁（[main-route-rules.spec.ts](../../tests/lint/main-route-rules.spec.ts)）在 `pnpm test` / `--project boundaries` 中强制验证全站页面、`public/` 资源、有界 LRU 与 `payloadExtraction: false` 契约。
- **生产态验收标尺**：改动渲染规则、缓存守卫、SSR 数据流或响应式骨架后，执行 `pnpm build:main` 并以 `NODE_ENV=production node apps/main/.output/server/index.mjs` 启动真实 Node 服务验证：
  1. **L1 SWR、规范键与零 `_payload.json`**：连续访问 `/manga`、`/manga/`、`/MANGA?utm_source=test`、`/manga?tags=校园` 仅触发 1 次上游请求，返回 `HTTP 200`、与 `nuxt.config.ts` 一致的 `Cache-Control`、`ETag`、零 `Set-Cookie`，且 HTML 内联完整 `__NUXT_DATA__`（无 `data-src=".../_payload.json"`）；
  2. **L1 异常、协议端点与 OG 卡片验收**：无效或跨类型作品/标签路径返回 `HTTP 404` + `Cache-Control: no-store` 且不进缓存、零 `[NUXT_E1005]`；上游故障时全部 L1 页面、`/sitemap.xml` 与 `/feed.xml` 返回 `HTTP 503` + `Cache-Control: no-store`，上游恢复后立即恢复 `200`；配置 `NUXT_APP_SECRET` 时动态 OG 卡片 `/_og/d/...` 与解析路由 `/_og/r/...` 返回 `1200×630` PNG（中/日文字形完整无缺字），伪造未签名请求返回 `403`，含 `.html` 或非法参数的 `/_og/` 请求返回 `400`，且普通页面 HTML 零 `MoelianOgSerif` `<link rel="preload">`；
  3. **L2 CSR 外壳与静态资源头**：冷访 L2 CSR 页零服务端上游请求，返回 SPA 外壳 `HTTP 200` + `Cache-Control: public, max-age=0, s-maxage=300` + `X-Robots-Tag: noindex, follow`，章节非法/不存在时在浏览器内渲染 `<NotFoundState />`；静态资源与 301 重定向响应头与 `nuxt.config.ts#routeRules` 一致；
  4. **双端渲染与零水合警告**：桌面宽屏（`1440×900`）、桌面窄屏（`390×844`）与移动设备模拟（`390×844`）下，访问 L1（含带 `?tags=` / `?key=` 直达）与 L2 页面零横向溢出、零 Vue 水合警告、零浏览器控制台警告，分类页双端筛选栏严格互斥，书架首帧书名与详情页样式正常。
