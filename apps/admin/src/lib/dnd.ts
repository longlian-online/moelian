export type SortableId = string | number;

export interface SortableMoveIndices {
  readonly from: number;
  readonly to: number;
}

export interface SortableReorderResult<T> {
  readonly items: ReadonlyArray<T>;
  readonly move: SortableMoveIndices | null;
}

export const moveArrayItem = <T>(
  items: ReadonlyArray<T>,
  from: number,
  to: number,
): ReadonlyArray<T> => {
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
  items: ReadonlyArray<T>,
  getItemId: (item: T) => SortableId,
): string => items.map((item) => String(getItemId(item))).join('\0');

export const moveSortableItemById = <T>(
  items: ReadonlyArray<T>,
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
  baseItems: ReadonlyArray<T>,
  previewItems: ReadonlyArray<T>,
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
