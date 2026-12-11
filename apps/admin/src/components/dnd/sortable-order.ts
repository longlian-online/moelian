import { moveArrayItem } from '@/lib/array';

export type SortableId = string | number;

export interface SortableMoveIndices {
  from: number;
  to: number;
}

interface SortableReorderResult<T> {
  items: Array<T>;
  move: SortableMoveIndices | null;
}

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
