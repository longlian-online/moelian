import type { DragDropProvider } from '@dnd-kit/react';
import { isSortable } from '@dnd-kit/react/sortable';
import type { ComponentProps } from 'react';

type DragDropEndEvent = Parameters<
  NonNullable<ComponentProps<typeof DragDropProvider>['onDragEnd']>
>[0];

export interface SortableMoveIndices {
  readonly from: number;
  readonly to: number;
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

export const resolveSortableMove = (event: DragDropEndEvent): SortableMoveIndices | null => {
  if (event.canceled) {
    return null;
  }
  const { source } = event.operation;
  if (source === null || !isSortable(source)) {
    return null;
  }
  const from = source.sortable.initialIndex;
  const to = source.sortable.index;
  return from !== to ? { from, to } : null;
};
