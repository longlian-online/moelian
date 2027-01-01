# 独立管理后台契约（`@moelian/admin`）

改动管理后台（Vite 8 Rolldown + React 19 + React Compiler + TanStack Router/Query/Form + HeroUI v3 + Tailwind CSS v4 + Zustand 5 + Recharts v3 + Motion 15 CSR SPA）页面、路由、状态、组件、样式、动效或图表前读本文件。

## 专题路由

- [admin-spatial-stability.md](../engineering/admin-spatial-stability.md) — 改动视口滚动容器、表格列轨、行操作栏、骨架屏、截断 Tooltip 或受控浮层退场保活之前
- [admin-dnd.md](../engineering/admin-dnd.md) — 新增或改动拖拽排序列表与二维虚拟网格之前
- [upload-and-storage.md](../engineering/upload-and-storage.md) — 改动章节直传、漫画理图、小说改字、预检弹窗或上传胶囊之前

## 分层 DAG、模块落点与 `.ts` / `.tsx` 重力

- **纵横双无环 DAG**（由 `lint/boundaries.mts` 与 `moelian/admin-architecture` 强制拦截）：
  - 纵向：`src/lib/` ← `src/stores/` ← `src/hooks/` ← `src/components/` ← `src/features/` ← `src/app/` & `src/routes/`。
  - 横向：`features/upload` 与 `features/chapters` 严禁反向依赖 `features/works`（含 `import type`）。
- **模块落点**：
  - 跨 ≥ 2 域的纯非 React 设施放 `src/lib/`（禁导 React/UI 与上层；按主题拆目录时不建 `index.ts` barrel，显式子路径导入）；
  - 跨业务域通用 Hook 放 `src/hooks/useXxx.ts`（一 Hook 一文件、禁止 `.tsx`）；
  - 无业务语义的设计系统原语放 `src/components/`（目录外禁止直导 `chart/chart-surface-context`、`dnd/sortable-order`、`resize/useEdgeResize` 等私有模块）；
  - 领域视图、表单与专属 Hook 留在 `src/features/<domain>/`；仅 1 处调用的内部辅助函数就地内聚回消费方，不为单测硬拆 `lib/`。
- **组合根与单一入口**：`configureOrpcAuth` 与 `configureAuthRuntime` 仅在 `src/app/router.tsx` 调用；`OpenAPILink` / `createORPCClient` 仅在 `src/lib/orpc/client.ts` 构造；`features/` 错误解析统一走 `@/lib/orpc/error`（不直导 `ORPCError` / `isDefinedError`，仅放行 `safe`），缓存统一经 `useQueryClient()` 获取（仅豁免非 React 上传引擎单例 `features/upload/engine.ts`）；生产 `src/` 禁止导入 `*ForTests`。
- **`.ts` 与 `.tsx` 分界公理**：含 JSX 或属于路由装配（`src/routes/**/*.tsx`、`src/app/router.tsx`）用 `.tsx`；`components/` 与 `features/` 下的 `.tsx` 用 `PascalCase.tsx`；含 Hook 无 JSX 用 `useXxx.ts`；纯数据/工具/Store 用 `kebab-case.ts`（`features/` 下非 `use*.ts` 禁止运行期导入 `react`）。视图依赖逻辑（`.tsx → .ts`），非视图 `.ts` 禁止值导入 `.tsx`，也不得用 `Pick<ViewProps>` 倒挂返回类型；`features/**/*.tsx` 禁止导出 `useXxx` Hook。
- **薄路由与新增页面 4 步清单**：
  1. 在 `features/<domain>/search.ts` 基于 `@/lib/search-params` 定义 Zod Search Schema、`stripSearchParams` 中间件与共享 `build*QueryOptions(search)`（跨层不导出 `DEFAULT_*_SEARCH`）；
  2. 在 `src/routes/` 声明 `validateSearch`、`search.middlewares`、**纯标量** `staticData`（禁放 JSX/函数/外部变量以保活 `autoCodeSplitting`）与同步非阻塞 `loader`（统一用 `warmQuery(context.queryClient, ...)`，避免 `async loader` 与阻塞式 `ensureQueryData` / `fetchQuery` / `prefetchQuery`）；
  3. 路由鉴权守卫统一复用 `@/features/auth/auth-guards`，路由文件不直引 `auth-refresh` / `auth.store`；
  4. 业务页仅导出单一 `*Page`，不拆仅服务单测的 `*PageView`；`src/routeTree.gen.ts` 自动生成，禁止手改。

## 四层状态归属

| 状态类型           | 唯一归属                      | 关键约定                                                                                                                                                                                               |
| ------------------ | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 服务端数据         | TanStack Query                | 经 `orpc.*.queryOptions()` / `mutationOptions()` 驱动；跨多域缓存失效归口 `@/lib/query-keys`；禁止拷贝进 Zustand                                                                                       |
| 筛选/排序/分页/Tab | TanStack Router Search Params | 经 `@/lib/search-params` + Zod v4 `.catch(...)` + `stripSearchParams` 剥离默认值；跨层 `<Link>` 直接传 `search={{}}`                                                                                   |
| 表单输入与校验     | TanStack Form                 | 直接复用 `@moelian/contracts` 导出的具名 Zod 写接口 Schema，不手写平行校验表                                                                                                                           |
| 全局纯客户端状态   | Zustand / 上传引擎外置状态    | `accessToken` 与当前用户仅存内存（禁入 `localStorage`/`sessionStorage`）；UI 偏好在 `ui.store.ts` 经 `partialize` 白名单持久化；上传任务经 `useSyncExternalStore` 订阅 `@moelian/upload-engine/client` |

## 主题、样式与 HeroUI v3（`v3.2.8`）实测纪律

- **单浅色暖调主题**：`index.html` 固定 `lang="zh-CN" class="light" data-theme="light"`，不引入 Dark Mode 或 `.dark` 分支。
- **样式入口与 Token 真源**：`src/main.tsx` 同步导入 `src/styles/app.css` 并通过异步 `import('@fontsource-variable/noto-sans-sc/index.css')` 将自托管字体码表剥离出首屏阻塞路径（独立产出带内容哈希的 1 年 `immutable` 缓存分片）；`app.css` 保持固定三行顺序：`@import 'tailwindcss';` → `@import '@heroui/styles';` → `@import './theme.css';`。颜色一律消费 `theme.css` 的 HeroUI 语义色（含 `--scrim` / `--on-scrim`），严禁使用 Tailwind 默认色板（含 `white`/`black`）或任意色值；字体/圆角/阴影/动效刻度使用命名刻度与 Tailwind v4 `@utility` / `@custom-variant mouse`（业务容器局部几何尺寸如 `w-55`、`max-w-[82vw]` 不受此限）；条件类名与 `className` 合并统一经 `@/lib/tv` 的 `cn()` / `tv()`（禁止绕过直导 `tailwind-variants`/`clsx`/`tailwind-merge`）。
- **HeroUI v3 复合 API 与易踩坑点**：
  - 全量采用复合组件与 `onPress`，不使用 v2 扁平属性；全局提示调用 `toast` / `toast.{info,success,warning,danger}`；破坏性二次确认走 `await confirm(...)`（`stores/confirm.store.ts`）。
  - 受控 `Modal` / `Drawer` / `AlertDialog` 将 `isOpen` / `onOpenChange` 绑在 `*.Backdrop` 上，且必须遵守**显隐与载荷分离**（独立布尔开关、关闭只切 `false` 不清空展示载荷与不立即 `revokeObjectURL`，由 `moelian/no-unsafe-overlay-close` 强制拦截，原理见 [admin-spatial-stability.md](../engineering/admin-spatial-stability.md)）。
  - `<Card>` 默认带 `gap-3`，清空内边距做分割线卡片（`p-0`）时同步声明 `gap-0 overflow-hidden`；白色 `<Card>` 内 `<Checkbox>` 用 `variant="secondary"`，`<Checkbox.Control>` 与 `<Radio.Control>` 补 `border border-border`；`<Select>` 统一消费 `@/components/studio-select`；分页栏统一复用 `<PaginationBar>`。
- **图标与低文本密度**：图标用 `lucide-react`（常规 `strokeWidth={1.75}`，大空/错态 `1.5`）；封面走 `<WorkCover>`（`278:400`），状态胶囊走 `<StatusBadge>`，大图走 `<Lightbox>`，数字与时间启用 `tabular-nums`；指标口径收敛进 `Info` `<Tooltip>`，省略冗余副标题。

## 动效分层、图表、时区与 React Compiler

- **性能分层（现代 CSS → 原生 WAAPI → 精准 FLIP）**：时长与曲线真源在 `theme.css` 与 `src/lib/motion.ts`。根 `AppProviders` 包裹 `<MotionConfig reducedMotion="user">` 与 `<LazyMotion features={loadMotionFeatures} strict>`（经 `src/app/motion-features.ts` 异步加载 `domLayout`），业务代码只导入 `m.*`（禁止 `motion.*`）。跨页切换由 `src/app/page-transition.ts` + View Transitions Level 2 承载（同路由筛选/分页/Tab `pathChanged === false` 严格跳过）；优先复用 `src/components/motion/`（`<MotionSize>`、`<MotionFloatBar>`、`<MotionIndicator>`、`<PublishPulse>`），禁用 `transition: all` 与 `ease-in`，所有动效必须响应 `prefers-reduced-motion: reduce`。
- **零冲突硬红线**：
  - HeroUI 浮层（`Modal` / `Drawer` / `AlertDialog` / `Popover` / `Tooltip`）外层不叠套 `AnimatePresence`；
  - 双宽抽屉外框、画廊长网格与 `@dnd-kit/react` 节点禁止挂载 Motion `layout`（`moelian/no-unsafe-dnd` 强制拦截）；
  - 高频滚动/拖拽面、虚拟大表与 `<ChartContainer>` 外层不包裹 `<MotionSize>`；
  - 所有排序面统一走 `@/components/dnd/SortableProvider`（细节见 [admin-dnd.md](../engineering/admin-dnd.md)）。
- **Recharts v3 与时区**：图表原语归口 `src/components/chart/`（`<ChartContainer>` 内置 `'use no memo';` 隔离 React Compiler，时长统一消费 `MOTION_CHART_DURATION_MS`）；日期时间格式化统一从 `@moelian/contracts/common` 导入 `SITE_TIME_ZONE`、`formatSiteDate`、`formatSiteDateTime`，不引入外部日期库。
- **React Compiler 纪律**：用派生状态替代在 `useEffect` 内 `setState`；避免在组件/Hook 中写 `try/finally` 触发 bailout；原生 `<button>` 显式声明 `type`；组件与 Hook 遵循 `func-style: expression`（`export const X = (...) => ...`）。
