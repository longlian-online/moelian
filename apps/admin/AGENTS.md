# apps/admin/AGENTS.md

本文件覆盖根 `AGENTS.md` 中 Nuxt 4 / Vuetify 前端约定，适用于独立后台应用 `@moelian/admin`（React 19 + Vite 8 Rolldown + TanStack Router / Query / Form + HeroUI v3 + Tailwind CSS v4 + Zustand 5 + Recharts v3 + Motion 15 CSR SPA）。

## 定位与目录槽位

- **应用定位**：纯静态 CSR SPA，通过 `@orpc/client` 对接 `@moelian/api`，不引入 SSR 或 Nuxt/Vue 运行时。
- **源码槽位（`src/`，单测镜像至 `tests/`）**：
  - `src/app/`：根装配 `providers.tsx`、`router.tsx`（同步注入 `configureOrpcAuth` 与 `configureAuthRuntime`，配置 `defaultPreload: 'intent'`、`defaultPreloadStaleTime: 0`、`defaultPreloadDelay: 100` 与 `StaticDataRouteOption`）、路由转场策略 `page-transition.ts`（经 `router.getMatchedRoutes()` 消费路由 `staticData`）与壳层 `AppShell.tsx`（内聚 5 项一级导航 `<Link>`；`220px`/`64px` 侧栏、`56px` 顶栏三固定项与四大真实插槽：`envBadgeSlot`、`uploadCapsuleSlot`、`renderMemberSlot`、`overlaySlot`）。
  - `src/hooks/`：跨业务域通用 React / Router / DOM Hook（`useCopyFeedback`、`useDebouncedSearchValue`、`useDelayedPending`、`useDialogOpenSession`、`useDirtyLeaveBlocker`），严禁依赖 `features/`、`app/`、`routes/`、`components/`。
  - `src/components/`：全站共享设计系统原语（`WorkspaceShell`、`studio-select.ts`、`PaginationBar`、`DataTable`、`TableRowActions`、`ConfirmDialog`、`DevEnvBadge`、`EmptyState`、`ErrorState`、`IconBadge`、`StatCard` / `StatCardSkeleton`、`TruncatedText`、`OverflowBadgeList`、`WorkCover`、`StatusBadge`、`Lightbox`）；成组原语按职责归口无 barrel 子目录：`src/components/chart/`（`chart-colors.ts`、`ChartContainer`、`ChartTooltip`、`ChartPortalCard`，内部私有 `chart-surface-context.ts`）、`src/components/dnd/`（`SortableProvider`，内部私有 `sortable-order.ts`）、`src/components/motion/`（`MotionFloatBar`、`MotionIndicator`、`MotionSize`、`PublishPulse`）、`src/components/resize/`（`ResizeHandle`，内部私有 `useEdgeResize.ts`）。
  - `src/features/<domain>/`：按业务域聚合视图与表单；`features/media/` 为全站唯一跨域媒体裁剪与延迟暂存深模块（`media-presets.ts` 几何与文案真源、`cover-encode.ts`、`useStagedMedia.ts`、`CoverCropDialog.tsx`、`MediaUploadProgress.tsx`）；`features/works/` 内聚作品专属画布生成器 `cover-canvas.ts` 与领域 Hook 目录 `hooks/`（`useWorkForm.ts`、`useWorkFormSubmission.ts`）；`features/upload/` 仅保留对接 `@moelian/upload-engine/client` 的薄适配器与体检/胶囊组件（`transport.ts`、`engine.ts`、`upload-dialog.store.ts`、`UploadPreFlightDialog.tsx`、`UploadPreFlightPanels.tsx`、`UploadCapsule.tsx`、`useUploadBeforeUnloadGuard.ts`），WebWorker 与 WASM 预处理统一封装在 `@moelian/upload-engine/client`。
  - `src/lib/`：纯非 React 基础设施叶子（`orpc/client.ts` 客户端与认证端口、`orpc/error.ts` 唯一权威 oRPC 错误码与安全中文文案解析、`query-client.ts`、`query-keys.ts` 跨多域协同缓存失效中立层、`array.ts` 通用数组位移 `moveArrayItem`、`env.ts`、`motion.ts` 动效参数单一真源、`tv.ts` 唯一 `tv`/`cn` 样式组合入口、`format.ts` `formatByteSize` 单一真源），严禁导入 React 或任何上层模块。
  - `src/routes/`：TanStack Router 薄文件路由（`validateSearch`、纯标量 `staticData`、统一鉴权守卫 `features/auth/auth-guards.ts`、经 `warmQuery` 非阻塞预热的 `loader` 与 `component`）；`src/routeTree.gen.ts` 由 Vite 插件自动生成并入库，禁止手改。
  - `src/stores/`：Zustand 纯客户端状态（`ui.store.ts`、`confirm.store.ts`；认证会话在 `features/auth/auth.store.ts`，体检弹窗开关上下文在 `features/upload/upload-dialog.store.ts`；上传任务状态归口 `@moelian/upload-engine/client` 并经 `useSyncExternalStore` 订阅）。
  - `src/styles/`：仅允许 `app.css`（入口顺序）与 `theme.css`（语义 Token 与合成层工具类）。
- **跨包与内部 DAG 边界**（`lint/boundaries.mts` 与 `moelian/admin-architecture` 强制拦截）：仅允许导入 `@moelian/contracts/{auth,admin,common,errors}`、`@moelian/upload-engine/{client,core}` 与浏览器安全依赖；禁止在 `src/` 导入 `@moelian/db`、`@moelian/main`、`@moelian/api`、`@moelian/contracts/public`、`@moelian/upload-engine/server`、`vue`、`@nestjs/*`、跨工作区相对路径或 `node:*`；禁止业务代码绕过 `@/components/dnd` 直接导入 `@dnd-kit/*`；禁止从目录外直接导入原语私有内部模块（`components/chart/chart-surface-context`、`components/dnd/sortable-order`、`components/resize/useEdgeResize`）；内部严格执行纵横双无环 DAG——纵向 `lib/` ← `stores/` ← `hooks/` ← `components/` ← `features/` ← `app/` & `routes/`，横向 `features/upload` 与 `features/chapters` 严禁反向依赖 `features/works`（含 `import type`）。
- **模块落点与新增页面铁律**（由 `moelian/admin-architecture` + `lint/boundaries.mts` 静态门禁锁定）：
  - **归属速查**：跨 ≥ 2 域纯非 React 设施放 `src/lib/`（禁导 React/UI 与上层；按主题拆目录时保持无 `index.ts` barrel 显式子路径导入，如 `lib/orpc/{client,error}.ts`）；跨业务域通用 Hook 放 `src/hooks/useXxx.ts`（一 Hook 一文件、禁止 `.tsx`）；无业务语义 UI 原语放 `src/components/`；仅 1 处调用的内部数学/适配就地内聚回消费方（不为单测硬拆 `lib/` 文件）；领域专属 Hook 留在所属 `features/<domain>/`。
  - **组合根与单一错误/缓存入口**：`configureOrpcAuth` 与 `configureAuthRuntime` 仅允许在 `src/app/router.tsx` 调用；`OpenAPILink` / `createORPCClient` 仅允许在 `src/lib/orpc/client.ts` 构造；生产源码 `src/` 严禁导入 `*ForTests` 测试复位函数；`features/` 禁止直接从 `@orpc/client` 导入 `ORPCError` / `isDefinedError`（统一复用 `@/lib/orpc/error` 的 `extractOrpcErrorCode` 与 `resolveOrpcErrorMessage`，仅放行 `safe`）；`features/` 禁止直引全局 `@/lib/query-client` 单例（仅豁免非 React 上传引擎单例 `features/upload/engine.ts`）。
  - **`.ts` 与 `.tsx` 分界公理（视图—逻辑单向原则，`moelian/admin-architecture` 强制拦截）**：
    - **后缀与命名判定**：含 JSX 语法或属于 TanStack Router 路由装配文件（`src/routes/**/*.tsx` 与 `src/app/router.tsx`）用 `.tsx`（其余非路由 `.tsx` 若无 JSX 由 `moelian/admin-architecture` 直接拦截）；`src/components/` 与 `src/features/` 下全部 `.tsx` 组件文件必须为 `PascalCase.tsx`；调用 React Hook 且不含 JSX 的模块用 `useXxx.ts`；纯数据/契约/工具/样式常量/Store 用 `kebab-case.ts`（`src/features/` 下非 `use*.ts` 的 `.ts` 文件禁止运行期导入 `react` / `react-dom`，仅放行 `import type`）。
    - **依赖重力**：视图依赖逻辑（`.tsx ──▶ .ts`），严禁非视图 `.ts` 对 `.tsx` 的运行期值导入（仅审慎放行编译期擦除的纯 `import type`，且不得由 `.ts` Hook 通过 `Pick<ViewProps>` 倒挂定义自身返回契约）。
    - **导出与分形边界**：仅服务单组件的私有 helper 与 `tv(...)` 留在 `.tsx` 内部；跨文件共享的非 JSX 常量、纯函数、契约与 Hook 一律落入 `.ts`（`src/features/**/*.tsx` 严禁导出 `useXxx` Hook；仅 `src/components/` 下与 `<XxxProvider>` 共享私有 Context 的极薄配套原语如 `useSortableItem` 为合法例外）；多媒介复杂域按子域分形（如 `features/chapters/{manga,novel}/` + 共享 `ChapterEditDialogShell`）。
  - **薄路由与新增页面 4 步清单**：(1) 在 `features/<domain>/search.ts` 基于 `@/lib/search-params` 定义 Zod Search Schema、`stripSearchParams` 中间件与共享 `build*QueryOptions(search)`（供路由 `loader` 与页面 `useQuery` 共享单一 query key，跨层不导出 `DEFAULT_*_SEARCH`）；(2) 在 `src/routes/` 声明 `validateSearch`、`search: { middlewares: [...] }`、**纯标量** `staticData`（`title`、`navPath`、`transition`、可选 `breadcrumb`，禁放 JSX/函数/外部变量以守住 `autoCodeSplitting`）与同步非阻塞 `loader`（统一用 `warmQuery(context.queryClient, ...)`，严禁 `async loader` 或 `ensureQueryData` / `fetchQuery` / `prefetchQuery`）；(3) 路由鉴权守卫统一复用 `@/features/auth/auth-guards`，路由文件禁止直引 `auth-refresh` / `auth.store`；(4) 业务页仅导出单一 `*Page`（禁止再拆仅服务单测的 `*PageView`），单测经 `tests/router-test-helpers.tsx` 直测真实路由组件。

## 视觉准则、图标语言与 HeroUI v3 氛围保真

- **单浅色暖调主题**：`index.html` 固定 `lang="zh-CN" class="light" data-theme="light"`，全站仅维护浅色单主题，不添加 Dark Mode 或 `.dark` 分支。
- **样式入口与语义化 Tailwind v4 Token 真源**：
  - `src/styles/app.css` 固定三行顺序：`@import 'tailwindcss';` → `@import '@heroui/styles';` → `@import './theme.css';`。全站无衬线字体统一自托管 `@fontsource-variable/noto-sans-sc`（在 `src/main.tsx` 先于 `app.css` 导入），并在 `theme.css` 的 `@theme` 中覆写 `--font-sans` 为单一真源（一次性随机密码沿用 `font-mono`，默认封面画布生成器沿用独立封面字体）。
  - **色彩 SSOT（HeroUI 语义色）**：`theme.css` 覆写 HeroUI v3 官方 `oklch` 语义变量（`--accent` 锚定主站 `#996866`，`--chart-2` 对应 `#c68d85`）并基于 HeroUI 原语补充暗底叠层色 `--scrim` / `--on-scrim`（供灯箱与图片暗幕使用）；全站业务代码严禁使用 Tailwind 默认色板（含 `white` / `black`）与 arbitrary 色值。
  - **设计规范层刻度 vs 业务容器尺寸**：复用 HeroUI + Tailwind 命名刻度（`text-2xs/xs/sm/base/lg/xl/2xl`、`rounded-none..3xl/full/field`、`shadow-none..2xl/surface/overlay/field`、`duration-press/state/size/drawer`），自定义交互原语（`studio-*`）与语义时长统一使用 Tailwind v4 `@utility`，精确指针悬浮变体使用 `@custom-variant mouse`（禁止遗留 `@layer utilities`）；严禁手写字体/圆角/阴影/动效任意值与裸数字 `duration-*`，业务容器局部几何尺寸（如 `w-55`、`max-w-[82vw]`、`lg:grid-cols-[280px_minmax(0,1fr)]`）不受此限且须遵循 v4 canonical 写法。
  - **样式组合与静态门禁**：条件类名拼接与外部 `className` 透传统一从 `@/lib/tv` 导入 `cn()` / `tv()`（禁止模板字符串硬拼，且 `lint/boundaries.mts` 禁止绕过 `@/lib/tv` 直接导入 `tailwind-variants` / `clsx` / `tailwind-merge`）；类名排序、换行与规范校验由根 Oxlint 的 `eslint-plugin-better-tailwindcss` 作为唯一 SSOT 裁决。
  - 保留 HeroUI v3 原生圆角、阴影与通透层次，不做 BEM 类大面积覆写，不叠复古纸纹底图。
- **HeroUI v3（`v3.2.8`）实测 API 纪律**：
  - 全量采用复合组件与 `onPress` 回调，不使用 v2 的 `<HeroUIProvider>`、`addToast` 或扁平属性写法。
  - 即时提示统一由根 `AppProviders` 挂载 `<Toast.Provider placement="top end" />`，业务调用 `toast` / `toast.{info,success,warning,danger}`。
  - 受控 `AlertDialog`、`Drawer`、`Modal` 直接将 `isOpen` / `onOpenChange` 绑在 `*.Backdrop` 上（不套外层 `DialogTrigger`），并严格遵守**显隐与载荷分离（`moelian/no-unsafe-overlay-close` 强制拦截）**：所有受控浮层（含 `Lightbox`）的 `isOpen` / `open` 必须由独立布尔状态控制，禁止直接写 `isOpen={target !== null}` 或在 `onOpenChange(false)` / `onClose` 中调用 `setTarget(null)` 清空展示数据或同步 `revokeObjectURL`，关闭时仅切 `false`、留待下次打开覆写，以保活 HeroUI / React Aria 的 100ms 退场动画不坍缩；`<Card>` 默认含 `gap-3`，清空内边距做分栏/分割线卡片（`p-0`）时必须同步声明 `gap-0 overflow-hidden`（避免分割线下方多出 12px 幽灵间距）；白色 `<Card>` 内的 `<Checkbox>` 使用 `variant="secondary"`，`<Checkbox.Control>` 与 `<Radio.Control>` 统一补 `border border-border` 保证未选中态清晰可见；所有 `<Select>` 触发器与值节点一律消费 `@/components/studio-select`（`studioSelectTriggerVariants` + `STUDIO_SELECT_VALUE_CLASS`）消除默认 `py-2` 与行高截断偏移；列表、画廊与来信底部分页栏统一复用 `@/components/PaginationBar`。
  - 破坏性二次确认统一走 `await confirm(...)`（`stores/confirm.store.ts` + `<ConfirmDialog>`），`tone: 'danger'` 自动禁用遮罩与 `ESC` 误关。
- **图标点缀与低文本密度**：
  - 统一使用 `lucide-react`（常规 UI `strokeWidth={1.75}`，大尺寸空/错态 `1.5`）；区块头与 KPI 指标统一使用 `<IconBadge>` 与 `<StatCard>`，指标口径收敛进 `Info` `<Tooltip>`，省略冗余解释性副标题与重复单位文字。
  - 作品封面统一走 `<WorkCover>`（锁定主站 `278:400` 比例与断链暖调占位）；状态胶囊走 `<StatusBadge>`；大图核验走 `<Lightbox>`；全站数字、计数与时间开启 `tabular-nums`（`table`、`time`、`[data-tabular]`）；文案使用平静自然的编辑出版汉语。

## 零抖动与空间契约（Spatial Contract Before Data）

> 完整反抖动设计准则、原语用法与 Playwright 验收标尺见 [docs/engineering/admin-spatial-stability.md](../../docs/engineering/admin-spatial-stability.md)。

- **视口锁定原语与滚动分离**：桌面端 `AppShell` 锁死 `lg:h-dvh lg:overflow-hidden`，业务页统一以 `<WorkspaceShell>` 承载「顶栏固定操作区 + 中间 `.studio-scrollbar`（含 `scrollbar-gutter: stable`）独立滚动区 + 底栏固定分页/提交区」，禁止页面最外层出现整页滚动条把分页器或提交按钮推离视口。纵向滚动容器（含 HeroUI `Modal.Body` / `Drawer.Body` / `AlertDialog.Body`）一律保持块级并在内层另包无高度上界的 `flex flex-col` 排版容器，弹窗内包裹 `*.Body` 的 `<form>` 必须声明 `flex min-h-0 flex-1 flex-col`（均由 `moelian/no-flex-scroll-container` 强制拦截）。
- **命中目标不动点（零点击漂移）**：工具栏左对齐行内，高频交互控件永远锚定在最左侧，可变宽度的计数徽章（`共 N 条`）与条件复位按钮严禁置于交互按钮上游；状态切换按钮与操作槽锁定最小宽度（`min-w-*`）；首次加载（`data === undefined`）不得在计数徽章上伪造 `0`，统一展示 `—` 占位。
- **表格固定轨道与单列一义**：`<DataTable>` 消费 `meta.width` 自动启用 `table-fixed` + `<colgroup>`，所有非主标题列（选择框、封面、序号、类型、篇幅、连载、状态、数字、时间、操作）必须声明确定宽度，仅 1–2 个主文本列弹性吸收剩余宽度；独立筛选维度必须一列一义，禁止把多个正交分类维度揉进同一单元格；表格行操作栏统一使用 `<TableRowActions>`（单行 `flex-nowrap`、全 `ghost` 降噪、无歧义纯 Icon + Tooltip / 双态与业务动作简短轻文字、低频与破坏性操作进 `⋯` 菜单并以 `<Description>` 展示禁用护栏）。
- **溢出省略信息 Tooltip SSOT**：禁止在业务代码中使用浏览器原生 `title="..."` 承接溢出文本或数值展开。单/多行截断文本统一用 `<TruncatedText>`（仅在真实 `scrollWidth > clientWidth` / `scrollHeight > clientHeight` 时懒触发 HeroUI `<Tooltip>`），多徽章集合统一用单行 `<OverflowBadgeList>`（`+N` 悬停 HeroUI `<Tooltip>`），缩写数值展开统一用 HeroUI `<Tooltip>`。
- **骨架屏 1:1 几何保真与 `keepPreviousData`**：禁止手写“估算高度的裸灰块”骨架；KPI 骨架统一用 `<StatCardSkeleton />`，表格骨架通过列 `meta.skeleton` 匹配行高与元素形态并预留底部分页栏高度，卡片列表骨架必须对齐真实条数与内边距；修改实态布局时同步更新对应骨架。所有带筛选/日期/分页参数的 `useQuery` 一律开启 `placeholderData: keepPreviousData`，禁止切换筛选闪回 Skeleton。

## 四层状态归属铁律

- **服务端状态 → TanStack Query**：列表、详情、统计全部经 `orpc.*.queryOptions()` / `mutationOptions()` 驱动，禁止把接口返回数据拷贝进 Zustand；React 组件与 Hook 统一经 `useQueryClient()` 获取客户端，非 React 动作函数显式接收 `QueryClient` 参数，跨多域协同缓存失效归口 `@/lib/query-keys`。
- **视图/筛选/排序/分页/Tab 状态 → TanStack Router Search Params**：统一经 `@/lib/search-params` 的 `createListSearchSchema` / `createSearchMiddleware` 与 Zod v4 `.catch(...)` 校验，并在路由 `search.middlewares` 注册 TanStack Router `stripSearchParams` 自动剥离与默认值相等的参数（含 `?q=` 兼容数字型搜索词、空字符串归一化后剥离）；跨层 `<Link>` 直接传 `search={{}}`，不向外导出 `DEFAULT_*_SEARCH`。
- **表单状态 → TanStack Form**：直接复用 `@moelian/contracts` 导出的具名 Zod 写接口 Schema 校验，不手写平行校验表。
- **全局纯客户端状态 → Zustand / 引擎外置状态**：Zustand 仅承接内存认证会话（`accessToken` 与当前用户，禁止写入 `localStorage` / `sessionStorage`）、经 `partialize` 白名单持久化的 UI 偏好（`ui.store.ts`）、指令式确认弹窗（`confirm.store.ts`）与轻薄体检弹窗上下文（`upload-dialog.store.ts`）；上传任务状态统一归口 `@moelian/upload-engine/client` 并经 `useSyncExternalStore` 订阅。

## 分层动效原语与零冲突红线

- **性能分层（现代 CSS → 原生 WAAPI → 精准 FLIP）**：时长与曲线单一真源集中在 `src/styles/theme.css`（`--ease-out`、`--ease-drawer`、`--duration-*`）与 `src/lib/motion.ts`（`MOTION_EASE`、`MOTION_EASE_CSS`、`MOTION_SPRING`、`MOTION_TWEEN`、`MOTION_SIZE_DURATION_MS`、`MOTION_CHART_DURATION_MS`）。
- **根级严格约束**：`AppProviders` 统一包裹 `<MotionConfig reducedMotion="user">` 与 `<LazyMotion features={domLayout} strict>`（`domLayout` 仅含 `domAnimation` + 布局 FLIP，不含 `drag`/`pan` 以与 `@dnd-kit/react` 零冲突）。业务与组件只允许导入轻量 `m.*`，禁止导入 `motion.*`。
- **按场景消费既定原语（优先复用 `src/components/motion/`，不散写临时动画壳）**：
  - **L1 现代 CSS 与原生 View Transitions**：`.studio-cover-hover`（仅在 `@media (hover: hover) and (pointer: fine)` 生效）、`.studio-press`、`.studio-dual-drawer`（已知目标宽 `680px` ↔ `min(90vw, 1280px)`）、`.studio-sidebar-width`、`.studio-fade-in`（`@starting-style`）；跨页路由切换统一由 `src/app/page-transition.ts` + TanStack Router `defaultViewTransition` + `theme.css` View Transitions Level 2 原语承载（仅在激活瞬间经 `html:active-view-transition-type(...)` 赋予 `[data-studio-stage]` / `[data-studio-header]` 命名，桌面端锁在 `<main>` 并 `overflow: clip`，侧栏/顶栏/浮层纹丝不动，同路由筛选/分页/Tab 更改 `pathChanged === false` 严格跳过，`prefers-reduced-motion` 自动降级为 120ms `plus-lighter` 淡化）。禁止 `transition: all` 与 `ease-in`。
  - **L2 原生 WAAPI 与微反馈**：`<MotionSize axis="height" | "width" | "both">` 以 `ResizeObserver` + `outer.animate()` 驱动内容变化引发的 `auto → auto` 容器宽高过渡（零 React 重渲染、零同步回流、静息态回归原生 `auto` 与 `overflow: visible`、支持中途无缝打断）；`<MotionFloatBar>` 挂载在零高度悬浮槽位（`h-0`）内避免批选撑动卡片高度；`<PublishPulse>`（`src/components/motion/PublishPulse.tsx`）用于上架/发布一次性微点亮。
  - **L3 精准 FLIP**：`<MotionIndicator>`（配合 `<LayoutGroup>` 共享 `layoutId`）负责侧栏、分段控制与 Tab 滑块。
- **零冲突硬禁令**：
  - 禁止在 HeroUI `Modal` / `Drawer` / `AlertDialog` / `Popover` / `Tooltip` 浮层外叠套 `AnimatePresence`（交由 HeroUI / React Aria 原生过渡）。
  - 禁止对双宽抽屉外框、画廊长网格或 `@dnd-kit/react` 拖拽节点挂载 Motion `layout`（由 `moelian/no-unsafe-dnd` 强制拦截）。
  - **受控拖拽排序契约**（完整规范见 [docs/engineering/admin-dnd.md](../../docs/engineering/admin-dnd.md)）：全站所有排序列表与网格必须经 `@/components/dnd/SortableProvider`（`SortableProvider` + `useSortableItem`）接入，强制禁用 `OptimisticSortingPlugin`、强制挂载 `<DragOverlay>` 并由 React 独占 DOM 父子拓扑；二维虚拟网格使用单父容器扁平 CSS Grid 配合 `paddingTop`/`paddingBottom` 窗口裁剪（严禁 `getVirtualItems().map` 按行包 `<div>`）；`ref` 稳定绑定且把手声明 `touch-none`（均由 `lint/boundaries.mts` 与 `moelian/no-unsafe-dnd` 静态门禁强制校验）。
  - 禁止在高频滚动/拖拽表面、大表虚拟滚动或 `<ChartContainer>`（`ResponsiveContainer`）外层包裹 `<MotionSize>`（图表保持固定高度，避免 `ResizeObserver` 回路）。
  - 全部新增动效必须完整响应 `prefers-reduced-motion: reduce`。

## 图表、时间与 React Compiler / 编码门禁

- **Recharts v3 图表**：原语统一归口 `src/components/chart/`（零 Recharts 纯色盘 `chart-colors.ts` 供 KPI 卡等轻量消费；`<ChartContainer>` 内置 `'use no memo';` 隔离 React Compiler 并通过私有 `ChartSurfaceContext` 桥接几何矩形；`<ChartPortalCard>` 承载 `overflow-hidden` `<Card>` 与同级 `overflow-visible` Portal 节点；`<ChartTooltip>` 经 `portal={portalContainer}` 与 `useLayoutEffect` 命令式更新 `translate3d` 坐标防边缘裁切）；全站图表过渡时长统一消费 `MOTION_CHART_DURATION_MS`（`320ms`）。
- **时间与时区单一真源**：日期与时间格式化统一从 `@moelian/contracts/common` 导入 `SITE_TIME_ZONE`、`formatSiteDate`、`formatSiteDateTime`，不引入外部日期库，不硬编码 `'Asia/Shanghai'`。
- **React Compiler 与全仓风格纪律**：
  - 避免在 `useEffect` 内调用 `setState`（优先用派生状态如 `WorkCover` 的 `failedSrc === src`，或命令式 DOM 写入），避免在组件/Hook 中写 `try/finally` 触发 React Compiler bailout。
  - 全量服从根仓库门禁：`func-style: expression`（组件与 Hook 用 `export const X = (...) => ...`）、`Array<T>`（仅在满足根规范所有权边界原则时使用 `ReadonlyArray<T>`）、对象契约优先 `interface`、禁 `any` 与无依据 `as`、原生 `<button>` 显式声明 `type`、注释正文 ≤2 行且单行 JSDoc 写在同一行。

## 前端单测与交付前验证

- **行为测试约定**：单测运行在 Vitest 5 + `happy-dom` + `@testing-library/react` + `@testing-library/user-event`（`apps/admin/vitest.config.mts`），测试路径与 `src/` 保持 1:1 镜像（`tests/lib/`、`tests/features/<domain>/`、`tests/pages/`）；优先按无障碍角色、标签与用户可见文本断言，不耦合组件内部类名；页面单测经 `tests/router-test-helpers.tsx` 直测真实 `*Page` 出口与 `validateSearch`，不拆仅服务单测的 `*PageView`。
- **`happy-dom` 环境约束**：
  - `tests/setup.ts` 全局设置 `MotionGlobalConfig.skipAnimations = true`，规避 `happy-dom@21` WAAPI mock 在 `cancel()` 后仍派发 `finish` 与未捕获 `AbortError` 的缺陷；渲染含 `m.*` 的组件单测须外包 `<LazyMotion features={domLayout} strict>`。
  - `happy-dom` 内建的 `ResizeObserver` 桩返回 `0×0` 会覆盖 Recharts `initialDimension`，图表渲染单测须在用例中 `vi.stubGlobal('ResizeObserver', undefined)` 并在 `afterEach` 调用 `vi.unstubAllGlobals()` 还原。
- **交付前必跑**：
  - `pnpm check`（依次校验 `fmt:check`、`spell`、`lint`、TS 6 + TS 7 原生 `typecheck`、`knip`）；
  - `pnpm exec vitest run --project admin`（触及跨包或配置时补跑全仓 `pnpm test`）；
  - `pnpm build:admin`（验证 Rolldown 生产构建与样式/Worker 打包无误）。
