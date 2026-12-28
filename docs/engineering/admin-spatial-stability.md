# 管理后台零抖动与空间契约规范

本文沉淀 `@moelian/admin` 的空间稳定性（Zero-Jitter / Anti-CLS）设计原语与验收标尺，防止交互漂移、表格列宽跳动与骨架屏塌陷在后续迭代中复发。

## 核心原则：空间契约先于数据

后台工作台的**控件坐标、表格列轨道、加载态与实态几何轮廓**属于界面骨架（Chrome）的不变量，必须先于异步业务数据确立，绝不允许数据长度、条目数量或接口返回顺序反向改变页面几何。

## 六项强制契约

### 1. 视口锁定与独立滚动容器

- 桌面端由 `AppShell`（`lg:h-dvh lg:overflow-hidden`）与 `WorkspaceShell` 统一锁定视口高度，顶栏筛选与底栏分页/提交常驻视口，仅中间列表或画布容器内部滚动。
- 滚动容器统一使用 `.studio-scrollbar`（内置 `scrollbar-gutter: stable`），防止筛选导致滚动条显隐时整块内容水平横移。
- **滚动视口与 Flex 排版栈分离（`moelian/no-flex-scroll-container` 强制门禁）**：禁止在同一元素上同时声明 `flex-col` 与纵向滚动（含 HeroUI `Modal.Body` / `Drawer.Body` / `AlertDialog.Body` 默认自带的 `overflow-y: auto`）。在有界高度的 `flex-col` 容器中，带 `overflow-hidden`（如圆角卡片、`<DataTable>`、裁剪画布）或空内容固定高度（如 `<Skeleton>`）的子项自动最小高度为 `0`，会被默认 `flex-shrink: 1` 压扁裁切而不触发滚动条。正确做法是外层保持块级滚动视口（`studio-scrollbar min-h-0 flex-1 overflow-y-auto`），内层用高度无上界的 `<div className="flex min-h-full flex-col gap-*">` 承载纵向排布与空态居中。
- **弹窗内 `<form>` 滚动链连续性**：若在 `Modal.Dialog` / `Drawer.Dialog` 内用 `<form>` 包裹 `Modal.Header` + `Modal.Body` + `Modal.Footer`，`<form>` 必须声明 `flex min-h-0 flex-1 flex-col`，否则高度约束在 `<form>` 处断裂，短视口下底栏会被外层 `overflow-clip` 裁切。
- **滚动视口与裁切容器的聚焦环保护（`moelian/no-flex-scroll-container` 强制门禁）**：HeroUI `status-focused` 聚焦环外延为 `ring-2`（`2px`）+ `--ring-offset-width`（`2px`）= `4px`，[theme.css](../../apps/admin/src/styles/theme.css) 统一将 `.modal__body` / `.drawer__body` / `.alert-dialog__body` 的水平负边距缓冲扩至 `6px`（`-0.375rem / 0.375rem`，净水平偏移为 `0`）。严禁在 `Modal.Body` / `AlertDialog.Body` 上写 `m-0 / mx-0 / p-0 / px-0` 抹除缓冲（垂直收紧仅写 `mt-0! / py-*`）；通栏抽屉若在 `Drawer.Body` 上清零内边距必须成对写 `m-0 p-0` 并由内层自带 ≥ 4px 水平内边距；直接铺满 `overflow-hidden` 容器的按钮必须声明 `focus-visible:ring-inset` 或 `-outline-offset-2`。
- **`WorkspaceShell contained` 下的子视图与展开区块**：在 `contained` 模式（`lg:overflow-hidden`）下，任何整页切换子视图（如章节排章面板）必须自带 `min-h-0 flex-1` 独立块级滚动区；顶部可展开面板须设置 `max-h-* overflow-y-auto` 上限，避免展开后把下方主表格或画布压扁至 `0px`。

### 2. 命中目标不动点（零点击漂移）

- 工具栏左对齐组中，高频交互按钮与筛选项永远排在最左锚点；动态变化的计数器（`共 N 部`）与条件出现的「清空筛选」只能放在交互组之后或右侧独立对齐组，严禁排在交互按钮左侧。
- 同位切换文案的按钮（如「设为正式结局」/「取消设定」）需锁定统一 `min-w-*`，避免点击瞬间牵动邻近控件。
- 首次查询 `data === undefined` 期间，计数徽章一律显示等宽占位 `—`（配合 `min-w-*` 与 `tabular-nums`），禁止先闪 `0 部 / 共 0 条` 再跳真实数字。

### 3. 表格固定轨道与单列一义

- `DataTable` 在任一列提供 `meta.width` 时自动输出 `<colgroup>` 并启用 `table-fixed`；较宽表格通过 `tableClassName="min-w-*"` 保护弹性主列最小可读宽度，窄屏下交由 `DataTable` 横向滚动与左右渐变阴影承接。
- **列宽分工**：选择框、封面、序号、类型、篇幅、连载、状态、数字指标、时间与操作列必须声明确定宽度；仅 1–2 个主标题列留空 `width` 弹性吸收余量。
- **列职责边界**：除主实体识别列允许「1 主标题 + 1 辅助副行」（如书名 + 作者/汉化组、昵称 + `@username`）外，独立筛选枚举与状态字段坚持一列一义，不将多个正交维度揉进同一列。
- **行操作栏单行定轨与分层降噪（`<TableRowActions>`）**：全站表格操作列统一消费 `@/components/TableRowActions` 原语，强制 `flex-nowrap` 单行不折行，所有行内按钮采用无实底 `variant="ghost"`，单行最多外露 1–2 个高频安全主动作加 1 个 `⋯` 更多菜单。图标语义无歧义的高频动作（编辑、预览、上传）用 `<TableRowIconButton>`（纯 Icon + HeroUI `<Tooltip>`），正反双态切换或业务专有动作（上架/下架、发布/下架、关联作品、采纳/移除）用 `<TableRowActionButton>` 保留简短轻文字并锁 `min-w-*`；低频高影响与破坏性操作统一收敛进 `<TableRowActionMenu>`（破坏性项置底以 `<Separator>` 隔离并标 `tone="danger"`，业务护栏禁用原因通过菜单项 `<Description>` 说明，不出现单条目 `⋯` 菜单）。

### 4. 省略与补充信息的 Tooltip SSOT

全站禁止用浏览器原生 `title="..."` 承接截断文本或数值展开，统一收口到标准 HeroUI `<Tooltip showArrow>`：

| 场景               | 唯一原语 / 模式         | 核心行为约束                                                                 |
| ------------------ | ----------------------- | ---------------------------------------------------------------------------- |
| 单/多行截断文本    | `<TruncatedText>`       | 仅在打开前惰性检测到真实溢出（`scrollWidth > clientWidth` 或高度溢出）才展示 |
| 多徽章集合（标签） | `<OverflowBadgeList>`   | 强制单行 `flex-nowrap` 保行高一致，超出部分收敛为 `+N` 胶囊悬停展开全部      |
| 缩写数值精确展开   | `<Tooltip delay={180}>` | 包裹缩写值（如 `1.2万`），`Tooltip.Trigger` 设 `role="presentation"` 防误触  |

### 5. 骨架屏 1:1 几何保真与 `keepPreviousData`

- **真数据先行（Summary-First Chrome）**：主从视图或弹窗切换详情时，凡摘要已掌握的元信息与工具栏（类型、状态、章节名、字数/页数统计、编辑模式切换）一律直接渲染真实壳层并仅守卫写操作，禁止整屏抹白退回裸骨架；仅对真正异步缺失的正文/图页载荷渲染骨架。
- **结构与模式同构**：KPI 卡片加载统一使用 `<StatCardSkeleton />`（与 `<StatCard>` 共享完全一致的三段高度盒模型）；表格骨架通过列 `meta.skeleton` 对齐真实行高并预留底部分页栏高度；小说编辑区共用 `<NovelEditorSkeleton />` 随 `novelEditorMode` 在稿纸线条流与逐段卡片间 1:1 同构。
- **防闪屏延迟、同步扫光与柔和浮现**：高频切换详情场景通过 `useDelayedPending`（默认 `120ms`）在快网下免闪骨架；多元素骨架容器统一挂载 `.studio-skeleton-group` 实现低墨水浓度的 HeroUI 容器级同步扫光（`prefers-reduced-motion: reduce` 自动静默）；异步内容落位挂载 `.studio-content-reveal` 柔和浮现，配合悬停/邻章轻量预取减少可见等待。
- **动态区平滑展开与工具栏内联锚定**：主内容流中加载前不确定是否存在的轻量条带须等待相关查询均就绪后通过 `<MotionSize axis="height">` 一次性平滑展开，避免多接口竞态连续下砸主内容区；首页待办胶囊已收敛至顶部筛选栏 `rightSlot`（与右锚「刷新」组成右侧自适应组，宽屏下含自定义日期态均同行展示、仅在容器真正不足宽时自然折行），保持指标区与趋势图之间高度零跳动。
- **硬刷新壳层承接**：认证路由守卫 `AuthenticatedPending` 渲染与当前侧栏折叠状态一致的 `AppShell` 暖调静态轮廓，避免硬刷新全白闪帧。
- **切换筛选零回退**：所有依赖筛选、搜索、排序、日期或分页参数的 `useQuery` 必须开启 `placeholderData: keepPreviousData`，以柔和 `opacity-60` / `opacity-65` 过渡而非销毁旧数据闪回骨架。

### 6. 受控浮层退场保活（显隐与载荷分离，`moelian/no-unsafe-overlay-close` 强制门禁）

HeroUI v3 浮层（`Modal` / `AlertDialog` / `Drawer`）底层由 React Aria `ModalOverlay` 与 `useOverlayExitHold` 托管：当 `isOpen` 从 `true` 切为 `false` 时，外壳会刻意驻留 DOM 播放 100ms CSS 退场动画，待动画结束后再卸载子树。若业务层把显隐与可空数据耦合，或在关闭回调里同步清空展示载荷，`.modal__dialog` 会在退场第 0 帧因内容被抽空而骤然压扁，或闪出空态/错误态/骨架屏。

- **独立布尔开关**：调用方为受控浮层（含 `Lightbox`）维护独立的 `open: boolean` 状态；浮层组件自身不得仅凭 `target !== null` 派生 `isOpen`（允许组合守卫 `isOpen && target !== null`）。
- **关闭只切 `false`，不清空数据**：在 `onOpenChange(false)`、Store `close()`（如 `confirm.store.ts`、`upload-dialog.store.ts`）以及 `useStagedMedia` 的 `closeCropSession()` 中，仅将开关置 `false`，不把展示对象、列表、页码索引置空，也不同步 `URL.revokeObjectURL`；旧载荷留待下次打开时覆写（对象 URL 在下次选图或组件卸载时统一回收）。
- **退场不回退骨架**：弹窗内异步查询（如 `ChapterEditDialogShell`）在已有渲染数据且进入退场期（`!effectiveOpen`）时，不得因保存触发的 `invalidateQueries`（`isFetching: true`）切回加载骨架。
- **重开复位交由会话计数**：需要重置表单局部状态的弹窗配合 `useDialogOpenSession(effectiveOpen)`，仅在 `false → true` 重开瞬间递增子表单 `key`，退场期保持 `key` 不变。

## Playwright 零抖动验收标尺

改动列表、筛选器、表格列或骨架屏后，建议用 Playwright 量化核查以下 4 项指标：

1. **按钮坐标不动**：点击筛选/切换按钮前后，测量按钮 `getBoundingClientRect().x` 与 `y`，偏差必须为 `0px`。
2. **表头轨道不动**：在筛选、搜索、排序、翻页与加载态切换前后，对比所有 `<th>` 的 `left` 与 `width`，偏差必须为 `0px`。
3. **骨架到实态零塌陷**：通过 Playwright 路由延迟（如延迟 API 响应 400ms）抓取骨架态与实态关键区块的 `top` / `height`，确认无大幅跳变与二次下压。
4. **真截断 Tooltip 生效**：验证短文本悬停不弹多余 Tooltip，超长文本悬停稳定弹出标准 HeroUI `<Tooltip>`。
