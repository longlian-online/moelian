# 公开阅读主站 UI 与交互规范

改动或新增 `apps/main` 的页面布局、按钮层级、空态/引导页或桌面/移动端选择控件前读本文件。本文件沉淀可跨页面复用的视觉与交互约定，避免同一语义在不同页面各写一套样式。

## 按钮视觉层级与语义

用视觉重量区分操作优先级，让用户一眼识别当前屏的核心动作与次级动作：

| 层级                 | 形态（参考样式）                                 | 语义与适用场景                                                                                                           |
| -------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| **主操作（实心）**   | 实色填充 + 白字（如 `#ae604e` / 危险 `#b14d4d`） | 当前屏的**唯一主行动（Primary CTA）**或高权重确认：空态「去逛逛 / 查看全部」、未登录「立即登录」、弹窗确认、底部批量删除 |
| **次操作（空心）**   | 透明底 + 浅色描边 + 深色字                       | 列表行内**重复出现**的常规入口（如历史记录每行的「继看」按钮），或与主按钮并列的次要动作——保留点击边界且不压过内容       |
| **轻量切换（无框）** | 纯文字或浅暖色底胶囊（无描边）                   | 工具栏高频切换与筛选（如媒介筛选胶囊、排序触发、管理模式开关），将视觉焦点留给主体内容                                   |

- **单屏唯一主行动**：同一视口内原则上只放 **1 个**实心按钮；列表项内反复出现的入口一律降级为空心描边，避免多个实心色块互相抢视线。

## 空态、未登录态与异常态

- **公用空态组件**：列表无数据与轻量缺省态统一复用 [EmptyState.vue](../../apps/main/app/components/common/EmptyState.vue)（内置 `useSiteTheme().themeConfig.logo` + 提示文案 + 可选主行动按钮与视觉居中布局），不逐页复制空态 DOM 与样式。
- **视觉居中**：空态、未登录引导卡与布局未定的轻量等待态在页面主体区（扣去顶栏，不考虑页脚）垂直居中，并微微上提视觉重心（略大于底部的留白视觉更稳）。
- **品牌占位图**：空态与引导态统一展示 `useSiteTheme().themeConfig.logo`（保持原始横向比例，`width: 150px; max-width: 50%; opacity: 0.8`），不混用随机插画。
- **公用异常组件**：404 与网络异常优先复用 [NotFoundState.vue](../../apps/main/app/components/common/NotFoundState.vue) 与 [NetworkErrorState.vue](../../apps/main/app/components/common/NetworkErrorState.vue)。

## 加载态与骨架屏原语

> **第一性原理**：骨架屏的本质是用「已知的空间结构占位」把空白等待转化为就地填充（防布局跳动、降主观等待感）；因此**布局可预知的首次内容区加载用骨架屏，布局未定、局部增量或操作过程反馈用转圈**。

| 加载场景                               | 唯一原语                                                           | 典型落点                                                                                                                                                                                                    |
| -------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **首次已知结构内容区加载**             | **骨架屏**（禁止裸居中 `<VProgressCircular>`）                     | 书架（`<BookshelfDisplay :works="[]" loading />`）、分类总览与筛选页、个人书架/历史已登录列表（`<UserHistoryList :items="[]" loading />`）、详情页、搜索首屏、阅读器正文/漫画页、移动分类管理列表、海报生成 |
| **已有内容的切 Tab / 筛选二次刷新**    | **保留旧内容 + `.moelian-refresh-fade`**（禁止退回骨架屏引发闪烁） | 书架排序、分类标签切换、搜索 Tab 切换、个人书架分页/媒介切换                                                                                                                                                |
| **布局未定门控 / 局部增量 / 操作反馈** | **轻量转圈、按钮 `loading` 或简短文字**                            | 个人书架登录态未决门控（`authLoading`）、无限滚动触底加载更多、章末分类采集内联加载、顶栏搜索联想下拉、提交按钮                                                                                             |

- **底层视觉原语**：统一使用 [layout.css](../../apps/main/app/assets/css/layout.css) 中的暖纸色系 Token（`--moelian-skeleton-base` / `--moelian-skeleton-highlight`）与 `.moelian-skeleton` 扫光类（内置 `prefers-reduced-motion: reduce` 静态降级），新增骨架不再逐组件复制 `@keyframes`。
- **结构归属领域组件**：骨架几何形态由对应内容组件通过 `loading` prop 或紧邻页面直接承载，确保真实卡片结构调整时骨架同步演进，不抽取跨业务的大杂烩骨架组件。

## 桌面端与移动端选择控件

- **列表筛选与排序**：书库（`/manga`、`/novel`）、分类结果（`/classify/[tagId]`）与个人书架/历史（`/shelf`）双端统一复用底部悬浮筛选胶囊 [FloatingFilterDock.vue](../../apps/main/app/components/common/FloatingFilterDock.vue) + [FloatingFilterRow.vue](../../apps/main/app/components/common/FloatingFilterRow.vue)（零 `useDevice` 拆分，纯 CSS 适配双端尺寸，支持收起为底部拉耳、点击外部与 `Esc` 关闭并恢复焦点）。
- **长文本 / 复杂面板**：移动端使用底部抽屉 `<VBottomSheet>`（样式参考 [WorkDescriptionSheet.vue](../../apps/main/app/components/common/WorkDescriptionSheet.vue)）；居中 `<VDialog>` 仅保留给破坏性确认（如批量删除）或登录/账号表单。

## 滚动条稳定性与浮层锁滚契约

为消除经典滚动条显隐引发的横向布局抖动与 Tab/筛选切换时的内容塌陷，主站以 [layout.css](../../apps/main/app/assets/css/layout.css)、[useRootSurface.ts](../../apps/main/app/composables/useRootSurface.ts) 与 [vuetify-scroll-lock.ts](../../apps/main/app/plugins/vuetify-scroll-lock.ts) 建立全站统一底座（由 [main-scroll-stability.spec.ts](../../tests/lint/main-scroll-stability.spec.ts) 守卫）：

- **根画布永久稳槽**：`html` 固定声明 `overflow-y: auto; scrollbar-gutter: stable;` 并经 [useRootSurface.ts](../../apps/main/app/composables/useRootSurface.ts) 统一通过 `--moelian-root-bg`、`--moelian-page-bg` 与 `--moelian-color-scheme` 同步外框、贴边页面及错误态画布底色，确保短/长页切换与弹窗锁滚期间初始包含块宽度恒定且右侧槽位无色差。
- **全局零抖动锁滚**：`VOverlay`、`VDialog`、`VBottomSheet`（经 [vuetify-scroll-lock.ts](../../apps/main/app/plugins/vuetify-scroll-lock.ts)）与 [AppDrawer.vue](../../apps/main/app/components/layout/AppDrawer.vue) 共享 [scroll-lock.ts](../../apps/main/app/lib/scroll-lock.ts) 按文档隔离的引用计数锁滚控制器（基于 `html.moelian-scroll-locked` + CSS `overscroll-behavior` / `touch-action: none`，不将 `html` 设为 `position: fixed`）。禁止在组件上显式写 `scroll-strategy="block"` 或耦合 `v-overlay-scroll-blocked`；需要放行文档滚动的浮层（如漫画阅读控制条、阅读手势引导）可显式声明 `scroll-strategy="none"`。
- **局部滚动与视口基准**：弹窗/抽屉/下拉菜单内滚动容器统一声明 `overscroll-behavior: contain;`（存在动态溢出的切换面板补 `scrollbar-gutter: stable;`）；固定定位或边界计算优先使用 `%` 与 [getLayoutViewportWidth()](../../apps/main/app/utils/viewport.ts)，避免混用包含滚动条宽度的 `vw` / `window.innerWidth`。
- **切 Tab / 筛选防塌陷**：列表与书架筛选切换优先启用 `useWorkPagination({ keepPreviousData: true })` 或保留已加载快照，统一复用 `.moelian-refresh-fade` / `.moelian-refresh-fade--active`（进入延迟 `150ms` 后淡出至 `opacity: 0.6`，退出零延迟恢复，兼容 `prefers-reduced-motion`），并保持旧列表挂载与旧空态文案稳定，仅首次加载未落位时展示骨架或居中加载态。
