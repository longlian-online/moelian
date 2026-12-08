# 管理后台零抖动与空间契约规范

本文沉淀 `@moelian/admin` 的空间稳定性（Zero-Jitter / Anti-CLS）设计原语与验收标尺，防止交互漂移、表格列宽跳动与骨架屏塌陷在后续迭代中复发。

## 核心原则：空间契约先于数据

后台工作台的**控件坐标、表格列轨道、加载态与实态几何轮廓**属于界面骨架（Chrome）的不变量，必须先于异步业务数据确立，绝不允许数据长度、条目数量或接口返回顺序反向改变页面几何。

## 五项强制契约

### 1. 视口锁定与独立滚动容器

- 桌面端由 `AppShell`（`lg:h-dvh lg:overflow-hidden`）与 `WorkspaceShell` 统一锁定视口高度，顶栏筛选与底栏分页/提交常驻视口，仅中间列表或画布容器内部滚动。
- 滚动容器统一使用 `.studio-scrollbar`（内置 `scrollbar-gutter: stable`），防止筛选导致滚动条显隐时整块内容水平横移。
- **滚动视口与 Flex 排版栈分离（`moelian/no-flex-scroll-container` 强制门禁）**：禁止在同一元素上同时声明 `flex-col` 与纵向滚动（含 HeroUI `Modal.Body` / `Drawer.Body` / `AlertDialog.Body` 默认自带的 `overflow-y: auto`）。在有界高度的 `flex-col` 容器中，带 `overflow-hidden`（如圆角卡片、`<DataTable>`、裁剪画布）或空内容固定高度（如 `<Skeleton>`）的子项自动最小高度为 `0`，会被默认 `flex-shrink: 1` 压扁裁切而不触发滚动条。正确做法是外层保持块级滚动视口（`studio-scrollbar min-h-0 flex-1 overflow-y-auto`），内层用高度无上界的 `<div className="flex min-h-full flex-col gap-*">` 承载纵向排布与空态居中。
- **弹窗内 `<form>` 滚动链连续性**：若在 `Modal.Dialog` / `Drawer.Dialog` 内用 `<form>` 包裹 `Modal.Header` + `Modal.Body` + `Modal.Footer`，`<form>` 必须声明 `flex min-h-0 flex-1 flex-col`，否则高度约束在 `<form>` 处断裂，短视口下底栏会被外层 `overflow-clip` 裁切。
- **`WorkspaceShell contained` 下的子视图与展开区块**：在 `contained` 模式（`lg:overflow-hidden`）下，任何整页切换子视图（如章节排章面板）必须自带 `min-h-0 flex-1` 独立块级滚动区；顶部可展开面板（如单作待整理暂存清单、收稿台内联认领面板）须设置 `max-h-* overflow-y-auto` 上限，避免展开后把下方主表格或画布压扁至 `0px`。

### 2. 命中目标不动点（零点击漂移）

- 工具栏左对齐组中，高频交互按钮与筛选项永远排在最左锚点；动态变化的计数器（`共 N 部`）与条件出现的「清空筛选」只能放在交互组之后或右侧独立对齐组，严禁排在交互按钮左侧。
- 同位切换文案的按钮（如「设为正式结局」/「取消设定」）需锁定统一 `min-w-*`，避免点击瞬间牵动邻近控件。
- 首次查询 `data === undefined` 期间，计数徽章一律显示等宽占位 `—`（配合 `min-w-*` 与 `tabular-nums`），禁止先闪 `0 部 / 共 0 条` 再跳真实数字。

### 3. 表格固定轨道与单列一义

- `DataTable` 在任一列提供 `meta.width` 时自动输出 `<colgroup>` 并启用 `table-fixed`；较宽表格通过 `tableClassName="min-w-*"` 保护弹性主列最小可读宽度，窄屏下交由 `DataTable` 横向滚动与左右渐变阴影承接。
- **列宽分工**：选择框、封面、序号、类型、篇幅、连载、状态、数字指标、时间与操作列必须声明确定宽度；仅 1–2 个主标题列留空 `width` 弹性吸收余量。
- **列职责边界**：除主实体识别列允许「1 主标题 + 1 辅助副行」（如书名 + 作者/汉化组、昵称 + `@username`）外，独立筛选枚举与状态字段坚持一列一义，不将多个正交维度揉进同一列。

### 4. 省略与补充信息的 Tooltip SSOT

全站禁止用浏览器原生 `title="..."` 承接截断文本或数值展开，统一收口到标准 HeroUI `<Tooltip showArrow>`：

| 场景               | 唯一原语 / 模式         | 核心行为约束                                                                 |
| ------------------ | ----------------------- | ---------------------------------------------------------------------------- |
| 单/多行截断文本    | `<TruncatedText>`       | 仅在打开前惰性检测到真实溢出（`scrollWidth > clientWidth` 或高度溢出）才展示 |
| 多徽章集合（标签） | `<OverflowBadgeList>`   | 强制单行 `flex-nowrap` 保行高一致，超出部分收敛为 `+N` 胶囊悬停展开全部      |
| 缩写数值精确展开   | `<Tooltip delay={180}>` | 包裹缩写值（如 `1.2万`），`Tooltip.Trigger` 设 `role="presentation"` 防误触  |

### 5. 骨架屏 1:1 几何保真与 `keepPreviousData`

- **真数据先行（Summary-First Chrome）**：主从视图切换详情时（如 `/staging` 收稿整理台），凡列表摘要已掌握的元信息与两层工具栏（类型、状态、归属、章节名、字数/页数统计、编辑模式切换）一律直接渲染真实壳层并仅守卫写操作，禁止整屏抹白退回裸骨架；仅对真正异步缺失的正文/图页载荷渲染骨架。
- **结构与模式同构**：KPI 卡片加载统一使用 `<StatCardSkeleton />`（与 `<StatCard>` 共享完全一致的三段高度盒模型）；表格骨架通过列 `meta.skeleton` 对齐真实行高并预留底部分页栏高度；小说编辑区共用 `<NovelEditorSkeleton />` 随 `novelEditorMode` 在稿纸线条流与逐段卡片间 1:1 同构；漫画网格骨架复用 `useCloudGridColumns` 真实列数与卡片盒模型。
- **防闪屏延迟、同步扫光与柔和浮现**：高频切换详情场景通过 `useDelayedPending`（默认 `120ms`）在快网下免闪骨架；多元素骨架容器统一挂载 `.studio-skeleton-group` 实现低墨水浓度的 HeroUI 容器级同步扫光（`prefers-reduced-motion: reduce` 自动静默）；异步内容落位挂载 `.studio-content-reveal` 柔和浮现，配合悬停/邻章轻量预取减少可见等待。
- **动态区平滑展开**：加载前不确定是否存在的轻量条带（如首页待办胶囊条），须等待相关查询均就绪后通过 `<MotionSize axis="height">` 一次性平滑展开，避免多接口竞态连续下砸主内容区。
- **硬刷新壳层承接**：认证路由守卫 `AuthenticatedPending` 渲染与当前侧栏折叠状态一致的 `AppShell` 暖调静态轮廓，避免硬刷新全白闪帧。
- **切换筛选零回退**：所有依赖筛选、搜索、排序、日期或分页参数的 `useQuery` 必须开启 `placeholderData: keepPreviousData`，以柔和 `opacity-60` / `opacity-65` 过渡而非销毁旧数据闪回骨架。

## Playwright 零抖动验收标尺

改动列表、筛选器、表格列或骨架屏后，建议用 Playwright 量化核查以下 4 项指标：

1. **按钮坐标不动**：点击筛选/切换按钮前后，测量按钮 `getBoundingClientRect().x` 与 `y`，偏差必须为 `0px`。
2. **表头轨道不动**：在筛选、搜索、排序、翻页与加载态切换前后，对比所有 `<th>` 的 `left` 与 `width`，偏差必须为 `0px`。
3. **骨架到实态零塌陷**：通过 Playwright 路由延迟（如延迟 API 响应 400ms）抓取骨架态与实态关键区块的 `top` / `height`，确认无大幅跳变与二次下压。
4. **真截断 Tooltip 生效**：验证短文本悬停不弹多余 Tooltip，超长文本悬停稳定弹出标准 HeroUI `<Tooltip>`。
