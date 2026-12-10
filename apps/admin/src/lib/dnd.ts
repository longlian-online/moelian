export type SortableId = string | number;

export interface SortableMoveIndices {
  from: number;
  to: number;
}

export interface SortableReorderResult<T> {
  items: Array<T>;
  move: SortableMoveIndices | null;
}

export const moveArrayItem = <T>(items: Array<T>, from: number, to: number): Array<T> => {
  if (
    !Number.isInteger(from) ||
    !Number.isInteger(to) ||
    from < 0 ||
    to < 0 ||
    from >= items.length ||
    to >= items.length ||
    from === to
  ) {
    return items;
  }
  const next = [...items];
  const moved = next.splice(from, 1);
  next.splice(to, 0, ...moved);
  return next;
};

export const buildSortableOrderKey = <T>(
  items: Array<T>,
  getItemId: (item: T) => SortableId,
): string => items.map((item) => String(getItemId(item))).join('\0');

export const moveSortableItemById = <T>(
  items: Array<T>,
  getItemId: (item: T) => SortableId,
  sourceId: SortableId,
  targetId: SortableId,
): SortableReorderResult<T> => {
  if (sourceId === targetId) {
    return { items, move: null };
  }
  const from = items.findIndex((item) => getItemId(item) === sourceId);
  const to = items.findIndex((item) => getItemId(item) === targetId);
  if (from === -1 || to === -1 || from === to) {
    return { items, move: null };
  }
  return {
    items: moveArrayItem(items, from, to),
    move: { from, to },
  };
};

export const resolveCommittedSortableMove = <T>(
  baseItems: Array<T>,
  previewItems: Array<T>,
  getItemId: (item: T) => SortableId,
  activeId: SortableId,
): SortableMoveIndices | null => {
  const from = baseItems.findIndex((item) => getItemId(item) === activeId);
  const to = previewItems.findIndex((item) => getItemId(item) === activeId);
  if (from === -1 || to === -1 || from === to) {
    return null;
  }
  return { from, to };
};
