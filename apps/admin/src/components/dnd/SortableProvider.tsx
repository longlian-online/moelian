import { closestCenter } from '@dnd-kit/collision';
import { KeyboardSensor, PointerActivationConstraints, PointerSensor } from '@dnd-kit/dom';
import type { DropAnimation } from '@dnd-kit/dom';
import { SortableKeyboardPlugin } from '@dnd-kit/dom/sortable';
import type { SortableTransition } from '@dnd-kit/dom/sortable';
import { DragDropProvider, DragOverlay } from '@dnd-kit/react';
import { useSortable } from '@dnd-kit/react/sortable';
import { createContext, useContext, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { MOTION_EASE_CSS } from '@/lib/motion';

import {
  buildSortableOrderKey,
  moveSortableItemById,
  resolveCommittedSortableMove,
} from './sortable-order';
import type { SortableId, SortableMoveIndices } from './sortable-order';

export type { SortableId, SortableMoveIndices } from './sortable-order';

type SortableDragSurface = 'handle' | 'card';

const SORTABLE_DRAG_SURFACE_ATTR_NAME = 'data-dnd-drag-surface' as const;
const DRAG_SURFACE_SELECTOR = `[${SORTABLE_DRAG_SURFACE_ATTR_NAME}="true"]`;
const INTERACTIVE_CONTROL_SELECTOR =
  'button, input, textarea, select, a[href], [contenteditable="true"], [role="button"]';

const CARD_DRAG_DISTANCE_PX = 6;
const CARD_TOUCH_DELAY_MS = 250;
const CARD_TOUCH_TOLERANCE_PX = 5;
const DROP_ANIMATION_DURATION_MS = 180;
const SORTABLE_TRANSITION_DURATION_MS = 200;

export const SORTABLE_DRAG_SURFACE_ATTR = {
  [SORTABLE_DRAG_SURFACE_ATTR_NAME]: 'true',
} as const;

// 显式省略 OptimisticSortingPlugin，确保 React 始终独占 DOM 父子拓扑，杜绝跨容器 removeChild 崩溃。
const CONTROLLED_SORTABLE_PLUGINS = [SortableKeyboardPlugin];

const SORTABLE_DROP_ANIMATION: DropAnimation = {
  duration: DROP_ANIMATION_DURATION_MS,
  easing: MOTION_EASE_CSS.out,
};

const SORTABLE_TRANSITION: SortableTransition = {
  duration: SORTABLE_TRANSITION_DURATION_MS,
  easing: MOTION_EASE_CSS.out,
  idle: false,
};

const isWithinHandle = (target: Element, handle: Element | undefined): boolean =>
  handle !== undefined && (target === handle || handle.contains(target));

const HANDLE_SENSORS = [PointerSensor, KeyboardSensor];

const CARD_SENSORS = [
  PointerSensor.configure({
    activatorElements: (source) => (source.element !== undefined ? [source.element] : []),
    preventActivation: (event, source) => {
      const { target } = event;
      if (!(target instanceof Element)) {
        return false;
      }
      if (target === source.element || isWithinHandle(target, source.handle)) {
        return false;
      }
      if (target.closest(DRAG_SURFACE_SELECTOR) !== null) {
        return false;
      }
      const interactive = target.closest(INTERACTIVE_CONTROL_SELECTOR);
      return interactive !== null && interactive !== source.element;
    },
    activationConstraints: (event, source) => {
      const { target } = event;
      if (target instanceof Element && isWithinHandle(target, source.handle)) {
        return undefined;
      }
      if (event.pointerType === 'touch') {
        return [
          new PointerActivationConstraints.Delay({
            value: CARD_TOUCH_DELAY_MS,
            tolerance: CARD_TOUCH_TOLERANCE_PX,
          }),
        ];
      }
      return [new PointerActivationConstraints.Distance({ value: CARD_DRAG_DISTANCE_PX })];
    },
  }),
  KeyboardSensor,
];

interface SortableConfigContextValue {
  disabled: boolean;
}

const SortableConfigContext = createContext<SortableConfigContextValue>({
  disabled: false,
});

interface DragSession<T> {
  activeId: SortableId;
  baseKey: string;
  baseItems: Array<T>;
  previewItems: Array<T>;
}

interface SortableRenderState<T> {
  items: Array<T>;
  activeId: SortableId | null;
  activeIndex: number;
  isDragging: boolean;
}

export interface SortableProviderProps<T> {
  items: Array<T>;
  getItemId: (item: T) => SortableId;
  disabled?: boolean;
  dragSurface?: SortableDragSurface;
  overlayClassName?: string;
  onCommit: (nextItems: Array<T>, moved: SortableMoveIndices) => void;
  renderOverlay: (item: T, index: number, items: Array<T>) => ReactNode;
  children: (state: SortableRenderState<T>) => ReactNode;
}

export interface UseSortableItemInput {
  id: SortableId;
  index: number;
  disabled?: boolean;
}

export interface UseSortableItemResult {
  ref: (element: Element | null) => void;
  handleRef: (element: Element | null) => void;
  isDragging: boolean;
  isDragSource: boolean;
  isDropping: boolean;
  isDropTarget: boolean;
}

export const useSortableItem = ({
  id,
  index,
  disabled = false,
}: UseSortableItemInput): UseSortableItemResult => {
  const config = useContext(SortableConfigContext);
  const effectiveDisabled = config.disabled || disabled;

  const { ref, handleRef, isDragging, isDragSource, isDropping, isDropTarget } = useSortable({
    id,
    index,
    disabled: effectiveDisabled,
    collisionDetector: closestCenter,
    plugins: CONTROLLED_SORTABLE_PLUGINS,
    transition: SORTABLE_TRANSITION,
  });

  return {
    ref,
    handleRef,
    isDragging,
    isDragSource,
    isDropping,
    isDropTarget,
  };
};

export const SortableProvider = <T,>({
  items,
  getItemId,
  disabled = false,
  dragSurface = 'handle',
  overlayClassName,
  onCommit,
  renderOverlay,
  children,
}: SortableProviderProps<T>) => {
  const [dragSession, setDragSession] = useState<DragSession<T> | null>(null);
  const sessionRef = useRef<DragSession<T> | null>(null);

  const baseKey = buildSortableOrderKey(items, getItemId);
  const activeSession = !disabled && dragSession?.baseKey === baseKey ? dragSession : null;
  const displayItems = activeSession?.previewItems ?? items;
  const activeId = activeSession?.activeId ?? null;
  const activeIndex =
    activeId !== null ? displayItems.findIndex((item) => getItemId(item) === activeId) : -1;

  const configValue = useMemo<SortableConfigContextValue>(() => ({ disabled }), [disabled]);
  const sensors = dragSurface === 'card' ? CARD_SENSORS : HANDLE_SENSORS;

  return (
    <SortableConfigContext.Provider value={configValue}>
      <DragDropProvider
        sensors={sensors}
        onDragEnd={(event) => {
          const session = sessionRef.current;
          sessionRef.current = null;
          setDragSession(null);
          if (session === null || session.baseKey !== baseKey || disabled || event.canceled) {
            return;
          }
          const moved = resolveCommittedSortableMove(
            session.baseItems,
            session.previewItems,
            getItemId,
            session.activeId,
          );
          if (moved !== null) {
            onCommit(session.previewItems, moved);
          }
        }}
        onDragOver={(event) => {
          event.preventDefault();
          if (disabled) {
            return;
          }
          const session = sessionRef.current;
          if (session === null || session.baseKey !== baseKey) {
            return;
          }
          const { source, target } = event.operation;
          if (source === null || target === null || source.id === target.id) {
            return;
          }
          const reordered = moveSortableItemById(
            session.previewItems,
            getItemId,
            source.id,
            target.id,
          );
          if (reordered.move === null) {
            return;
          }
          const nextSession: DragSession<T> = {
            ...session,
            previewItems: reordered.items,
          };
          sessionRef.current = nextSession;
          setDragSession(nextSession);
        }}
        onDragStart={(event) => {
          if (disabled) {
            return;
          }
          const { source } = event.operation;
          if (source === null) {
            return;
          }
          const exists = items.some((item) => getItemId(item) === source.id);
          if (!exists) {
            return;
          }
          const nextSession: DragSession<T> = {
            activeId: source.id,
            baseKey,
            baseItems: items,
            previewItems: items,
          };
          sessionRef.current = nextSession;
          setDragSession(nextSession);
        }}
      >
        {children({
          items: displayItems,
          activeId,
          activeIndex,
          isDragging: activeId !== null,
        })}

        <DragOverlay className={overlayClassName} dropAnimation={SORTABLE_DROP_ANIMATION}>
          {(source) => {
            const index = displayItems.findIndex((item) => getItemId(item) === source.id);
            const item = index !== -1 ? displayItems[index] : undefined;
            if (item === undefined) {
              return null;
            }
            return renderOverlay(item, index, displayItems);
          }}
        </DragOverlay>
      </DragDropProvider>
    </SortableConfigContext.Provider>
  );
};
