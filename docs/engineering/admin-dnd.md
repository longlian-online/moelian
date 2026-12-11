# 管理后台拖拽排序契约与防复发规范

本文沉淀 `@moelian/admin` 使用 `@dnd-kit/react`（0.5.x）的底层约束、统一受控原语与静态门禁，防止跨容器命令式 DOM 搬运导致的 `removeChild` 崩溃与虚拟列表布局失步在后续迭代中复发。

## 核心不变量：React 独占 DOM 父子拓扑

React Fiber Reconciler 在提交卸载（`removeChild`）与重排（`insertBefore`）时，严格假定每个宿主节点仍挂载在 React 记录的父节点下（`domNode.parentNode === expectedParentDom`）。

`@dnd-kit/react@0.5.x` 底层基于框架无关的 `@dnd-kit/dom`，与旧代纯 CSS `transform` 的 `@dnd-kit/sortable` 不同：

- **`OptimisticSortingPlugin`（默认开启）**：在 `dragover` 时直接调用 `targetElement.insertAdjacentElement(...)` 移动真实 DOM 节点，跨越不同父容器时会直接改写节点父级。
- **默认 `Feedback`（未挂载 `<DragOverlay>` 时）**：向 React 托管容器插入外部克隆的 `placeholder` 兄弟节点，并监听 `document.body` 把真实节点追随 `placeholder` 移动，同时在落位动画期间保留该外部节点。
- **行包裹虚拟列表冲突**：当 `@tanstack/react-virtual` 按行渲染独立 `<div className="grid">` 父容器时，跨行拖拽会同时触发 CSS Grid 隐式换行、行高翻倍与 React `removeChild` 崩溃。

## 架构决策与唯一入口

| 维度             | 采用方案                                                                                                                                                            | 明确不做                                          | 原因                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | -------------------------------------------------------------------------- |
| 业务调用入口     | 统一从 `apps/admin/src/components/dnd/SortableProvider.tsx` 导入 `SortableProvider` / `useSortableItem`                                                             | 业务代码直接导入 `@dnd-kit/*`                     | 由 `lint/boundaries.mts` 强制封口，杜绝裸调默认配置                        |
| 排序状态归属     | `SortableProvider` 在 `onDragOver` 中 `event.preventDefault()` 并由 React 更新预览顺序，`onDragEnd` 统一提交，`Escape` 取消回滚                                     | 启用 `OptimisticSortingPlugin` 乐观搬运 DOM       | 保持 React 独占 DOM 拓扑，零 `removeChild` 风险                            |
| 拖拽浮层反馈     | `SortableProvider` 类型强制 `renderOverlay` 并始终渲染 `<DragOverlay>`                                                                                              | 省略 `<DragOverlay>` 依赖默认 `Feedback` 克隆占位 | `Feedback.overlay` 存在时底层 `placeholder` 为 `null`，无外部兄弟节点注入  |
| 二维长网格虚拟化 | 单一扁平 CSS Grid 父容器配合 `paddingTop` / `paddingBottom` 行窗口裁剪，并对滚出视口的当前拖拽项以 `fixed invisible` 原位保活                                       | `getVirtualItems().map` 按行包裹嵌套 `.map` 卡片  | 所有可见卡片共享同一 React 父节点，跨行零卸载重建、不闪骨架且原生支持 FLIP |
| 网格与列表碰撞   | 统一在 `useSortableItem` 启用 `@dnd-kit/collision` 的 `closestCenter`                                                                                               | 仅依赖 `pointerIntersection` 导致尾行空白区失配   | 指针命中卡片时保持精确匹配，拖到尾行空白区自然吸附末尾                     |
| 拖拽交互模式     | 列表默认 `dragSurface="handle"` 仅把手触发；漫画画页网格启用 `dragSurface="card"` 整卡可拖（桌面 6px 距离阈值、触屏 250ms 延迟，把手仍立即起拖且声明 `touch-none`） | 无门槛整卡抢占点击或把手缺失 `touch-none`         | 点击预览与拖拽排序、触屏滚动互不冲突                                       |

## 五项强制契约

1. **禁止业务层裸导 `@dnd-kit/*`**：所有可排序列表与网格必须通过 `SortableProvider` 与 `useSortableItem` 接入；仅 `apps/admin/src/components/dnd/**` 允许适配底层依赖，且适配层内也禁止导入 `OptimisticSortingPlugin`。
2. **禁止按行包裹虚拟化嵌套 Sortable**：同一排序组内的所有条目必须挂载在同一扁平父容器下。虚拟滚动只能计算可见区间并以 `paddingTop` / `paddingBottom` 维持滚动高度，同时保活当前激活拖拽项避免超过 `overscan` 后被 `unregister()`。
3. **稳定绑定 `ref`，禁止条件解绑**：`useSortableItem` 返回的 `ref` 必须无条件挂在宿主节点上，严禁写成 `ref={disabled ? undefined : ref}`；启停状态一律通过 `disabled` 参数控制。
4. **把手必须声明 `touch-none`**：所有绑定 `handleRef` 的拖拽把手必须包含 `touch-none`（`touch-action: none`），防止触控板或触屏在起拖瞬间被浏览器滚动手势抢占触发 `pointercancel`。
5. **禁止与 Motion `layout` 叠用**：Sortable 宿主节点禁止挂载 `motion/react` 的 `layout` 属性，换位过渡统一交由 `@dnd-kit` 内置 WAAPI `Sortable.animate()`（自动响应 `prefers-reduced-motion: reduce`）。

## 静态门禁与回归验收

### 静态门禁

| 门禁来源                       | 规则名                  | 拦截目标                                                                                                                                                                           |
| ------------------------------ | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lint/boundaries.mts`          | `no-restricted-imports` | 禁止 `apps/admin/src/**` 绕过 `@/components/dnd` 直接导入 `@dnd-kit/*`；适配层内禁止导入 `OptimisticSortingPlugin`                                                                 |
| `lint/rules/no-unsafe-dnd.mts` | `moelian/no-unsafe-dnd` | 拦截 `OptimisticSortingPlugin` 引用、Sortable 条件解绑 `ref`、`handleRef` 缺少 `touch-none`、Sortable 节点挂载 Motion `layout`、`getVirtualItems().map` 嵌套 `.map` 的行包裹虚拟化 |

### 回归验收清单

新增或改动任何拖拽排序面时，必须同时覆盖以下验证：

- **纯逻辑与组件单测**：覆盖 `moveSortableItemById` / `resolveCommittedSortableMove`、拖拽提交、`Escape` 取消回滚、`disabled` 拦截、长列表滚出视口保活。
- **真实浏览器（Playwright）验收**：在 `ChapterReorderPanel` 与 `MangaChapterEditDialog` 拖拽重排（含跨多行上下拖拽、拖拽中按 `Escape` 取消），确认控制台零报错且 DOM 父容器唯一。
