/**
 * 计算目标元素相对于滚动容器顶部的布局偏移，避免受菜单入场缩放 transform 干扰。
 */
const getOffsetTopWithin = (element: HTMLElement, container: HTMLElement): number => {
  let top = 0;
  let current: HTMLElement = element;
  while (current !== container) {
    top += current.offsetTop;
    const parent = current.offsetParent;
    if (!(parent instanceof HTMLElement)) break;
    current = parent;
  }
  if (current === container) return top;
  // 容器未建立定位上下文时回退到几何坐标差值。
  const containerRect = container.getBoundingClientRect();
  const elementRect = element.getBoundingClientRect();
  return container.scrollTop + (elementRect.top - containerRect.top);
};

/** 查找真正承担纵向滚动的容器（默认是列表本身，受限视口下可能是外层 overlay）。 */
const resolveScrollContainer = (listContainer: HTMLElement): HTMLElement => {
  if (listContainer.scrollHeight > listContainer.clientHeight) return listContainer;
  const parent = listContainer.parentElement;
  if (parent && parent.scrollHeight > parent.clientHeight) {
    const { overflowY } = getComputedStyle(parent);
    if (overflowY === 'auto' || overflowY === 'scroll') return parent;
  }
  return listContainer;
};

/**
 * 将当前章节项滚动到章节列表的可见区域中央。
 */
export const scrollActiveChapterIntoView = (
  listContainer: HTMLElement,
  activeItem: HTMLElement,
): boolean => {
  const scrollContainer = resolveScrollContainer(listContainer);
  const maxScrollTop = Math.max(0, scrollContainer.scrollHeight - scrollContainer.clientHeight);
  if (maxScrollTop === 0) {
    scrollContainer.scrollTop = 0;
    return false;
  }
  const offsetTop = getOffsetTopWithin(activeItem, scrollContainer);
  const itemHeight = activeItem.offsetHeight || activeItem.getBoundingClientRect().height;
  const targetScrollTop = offsetTop - (scrollContainer.clientHeight - itemHeight) / 2;
  scrollContainer.scrollTop = Math.min(maxScrollTop, Math.max(0, Math.round(targetScrollTop)));
  return true;
};

/**
 * 计算虚拟滚动列表中让当前章节居中显示的起始索引。
 */
export const getCenteredVirtualScrollIndex = (
  activeIndex: number,
  containerHeight: number,
  itemHeight: number,
): number => {
  if (activeIndex <= 0) return 0;
  const safeItemHeight = Math.max(1, itemHeight);
  const visibleCount = Math.max(1, Math.floor(containerHeight / safeItemHeight));
  const leadingItems = Math.floor((visibleCount - 1) / 2);
  return Math.max(0, activeIndex - leadingItems);
};
