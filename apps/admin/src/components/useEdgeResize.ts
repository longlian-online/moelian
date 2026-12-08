import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  RefObject,
} from 'react';

export type ResizeEdge = 'bottom' | 'left' | 'right' | 'top';

interface EdgeMeta {
  readonly axis: 'x' | 'y';
  readonly sign: 1 | -1;
  readonly ariaOrientation: 'horizontal' | 'vertical';
  readonly cursor: 'col-resize' | 'row-resize';
  readonly growKey: 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'ArrowUp';
  readonly shrinkKey: 'ArrowDown' | 'ArrowLeft' | 'ArrowRight' | 'ArrowUp';
}

const DEFAULT_KEYBOARD_STEP_PX = 16;
const DEFAULT_KEYBOARD_SHIFT_STEP_PX = 48;

const EDGE_META: Readonly<Record<ResizeEdge, EdgeMeta>> = {
  right: {
    axis: 'x',
    sign: 1,
    ariaOrientation: 'vertical',
    cursor: 'col-resize',
    growKey: 'ArrowRight',
    shrinkKey: 'ArrowLeft',
  },
  left: {
    axis: 'x',
    sign: -1,
    ariaOrientation: 'vertical',
    cursor: 'col-resize',
    growKey: 'ArrowLeft',
    shrinkKey: 'ArrowRight',
  },
  bottom: {
    axis: 'y',
    sign: 1,
    ariaOrientation: 'horizontal',
    cursor: 'row-resize',
    growKey: 'ArrowDown',
    shrinkKey: 'ArrowUp',
  },
  top: {
    axis: 'y',
    sign: -1,
    ariaOrientation: 'horizontal',
    cursor: 'row-resize',
    growKey: 'ArrowUp',
    shrinkKey: 'ArrowDown',
  },
};

interface DragSession {
  readonly pointerId: number;
  readonly startCoord: number;
  readonly startSize: number;
  readonly effectiveMax: number;
  currentSize: number;
  hasMoved: boolean;
}

const clampSize = (size: number, min: number, max: number): number =>
  Math.round(Math.min(max, Math.max(min, size)));

const resolveEffectiveMax = (
  container: HTMLElement | null,
  axis: 'x' | 'y',
  min: number,
  max: number,
  minSiblingSize: number | undefined,
): number => {
  if (container === null || minSiblingSize === undefined) {
    return max;
  }
  const containerSize = axis === 'x' ? container.clientWidth : container.clientHeight;
  if (containerSize <= 0) {
    return max;
  }
  return Math.max(min, Math.min(max, containerSize - minSiblingSize));
};

const applyCssVar = (element: HTMLElement | null, cssVar: `--${string}`, size: number): void => {
  element?.style.setProperty(cssVar, `${size}px`);
};

const resolveContainerElement = (
  containerRef: RefObject<HTMLElement | null> | undefined,
  handleRef: RefObject<HTMLDivElement | null>,
): HTMLElement | null =>
  containerRef !== undefined ? containerRef.current : (handleRef.current?.parentElement ?? null);

const safeSetPointerCapture = (element: HTMLElement, pointerId: number): void => {
  if (typeof element.setPointerCapture !== 'function') {
    return;
  }
  try {
    element.setPointerCapture(pointerId);
  } catch {
    // pass
  }
};

const safeReleasePointerCapture = (element: HTMLElement, pointerId: number): void => {
  if (typeof element.releasePointerCapture !== 'function') {
    return;
  }
  try {
    if (typeof element.hasPointerCapture !== 'function' || element.hasPointerCapture(pointerId)) {
      element.releasePointerCapture(pointerId);
    }
  } catch {
    // pass
  }
};

export interface UseEdgeResizeOptions {
  readonly edge: ResizeEdge;
  readonly value: number;
  readonly defaultValue: number;
  readonly min: number;
  readonly max: number;
  readonly minSiblingSize?: number;
  readonly step?: number;
  readonly shiftStep?: number;
  readonly cssVar: `--${string}`;
  readonly containerRef?: RefObject<HTMLElement | null>;
  readonly onCommit: (nextSize: number) => void;
  readonly onResizingChange?: (resizing: boolean) => void;
}

/** 1D 边缘拖拽无头 Hook；拖拽期直写 CSS 变量零重渲染，松手或键盘操作提交尺寸。 */
export const useEdgeResize = ({
  edge,
  value,
  defaultValue,
  min,
  max,
  minSiblingSize,
  step = DEFAULT_KEYBOARD_STEP_PX,
  shiftStep = DEFAULT_KEYBOARD_SHIFT_STEP_PX,
  cssVar,
  containerRef,
  onCommit,
  onResizingChange,
}: UseEdgeResizeOptions) => {
  const meta = EDGE_META[edge];
  const handleRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  const onResizingChangeRef = useRef(onResizingChange);

  useEffect(() => {
    onResizingChangeRef.current = onResizingChange;
  });

  const updateResizing = (next: boolean): void => {
    setIsResizing(next);
    onResizingChange?.(next);
  };

  // 拖拽态由 pointermove 直接写 CSS 变量，避免外部异步刷新重渲染覆写拖拽中尺寸。
  useLayoutEffect(() => {
    if (dragRef.current === null) {
      applyCssVar(resolveContainerElement(containerRef, handleRef), cssVar, value);
    }
  }, [containerRef, cssVar, value]);

  useEffect(() => {
    // 外传祖先 containerRef 在首帧子组件 layoutEffect 后才挂载，首帧补齐一次同步。
    if (containerRef !== undefined && dragRef.current === null) {
      applyCssVar(containerRef.current, cssVar, value);
    }
  }, [containerRef, cssVar, value]);

  useEffect(() => {
    if (!isResizing) {
      return undefined;
    }
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.cursor = meta.cursor;
    document.body.style.userSelect = 'none';

    const handleWindowKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') {
        return;
      }
      const session = dragRef.current;
      if (session === null) {
        return;
      }
      event.preventDefault();
      dragRef.current = null;
      if (handleRef.current !== null) {
        safeReleasePointerCapture(handleRef.current, session.pointerId);
      }
      applyCssVar(resolveContainerElement(containerRef, handleRef), cssVar, value);
      setIsResizing(false);
      onResizingChangeRef.current?.(false);
    };

    window.addEventListener('keydown', handleWindowKeyDown);
    return () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener('keydown', handleWindowKeyDown);
    };
  }, [containerRef, cssVar, isResizing, meta.cursor, value]);

  const finishDrag = (commit: boolean, pointerId: number): void => {
    const session = dragRef.current;
    if (session === null || session.pointerId !== pointerId) {
      return;
    }
    dragRef.current = null;
    if (handleRef.current !== null) {
      safeReleasePointerCapture(handleRef.current, session.pointerId);
    }
    updateResizing(false);

    const container = resolveContainerElement(containerRef, handleRef);
    if (commit && session.hasMoved) {
      applyCssVar(container, cssVar, session.currentSize);
      if (session.currentSize !== value) {
        onCommit(session.currentSize);
      }
      return;
    }
    applyCssVar(container, cssVar, value);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    const effectiveMax = resolveEffectiveMax(
      resolveContainerElement(containerRef, handleRef),
      meta.axis,
      min,
      max,
      minSiblingSize,
    );
    const startSize = clampSize(value, min, effectiveMax);
    const startCoord = meta.axis === 'x' ? event.clientX : event.clientY;
    dragRef.current = {
      pointerId: event.pointerId,
      startCoord,
      startSize,
      effectiveMax,
      currentSize: startSize,
      hasMoved: false,
    };
    safeSetPointerCapture(event.currentTarget, event.pointerId);
    updateResizing(true);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const session = dragRef.current;
    if (session === null || session.pointerId !== event.pointerId) {
      return;
    }
    const coord = meta.axis === 'x' ? event.clientX : event.clientY;
    const delta = (coord - session.startCoord) * meta.sign;
    if (delta !== 0) {
      session.hasMoved = true;
    }
    const nextSize = clampSize(session.startSize + delta, min, session.effectiveMax);
    if (nextSize !== session.currentSize) {
      session.currentSize = nextSize;
      applyCssVar(resolveContainerElement(containerRef, handleRef), cssVar, nextSize);
    }
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>): void => {
    finishDrag(true, event.pointerId);
  };

  const handlePointerCancel = (event: ReactPointerEvent<HTMLDivElement>): void => {
    finishDrag(false, event.pointerId);
  };

  const handleLostPointerCapture = (event: ReactPointerEvent<HTMLDivElement>): void => {
    finishDrag(true, event.pointerId);
  };

  const handleDoubleClick = (): void => {
    const container = resolveContainerElement(containerRef, handleRef);
    const effectiveMax = resolveEffectiveMax(container, meta.axis, min, max, minSiblingSize);
    const nextSize = clampSize(defaultValue, min, effectiveMax);
    applyCssVar(container, cssVar, nextSize);
    if (nextSize !== value) {
      onCommit(nextSize);
    }
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const container = resolveContainerElement(containerRef, handleRef);
    const effectiveMax = resolveEffectiveMax(container, meta.axis, min, max, minSiblingSize);
    const currentRendered = clampSize(value, min, effectiveMax);
    const delta = event.shiftKey ? shiftStep : step;

    let nextSize: number | null = null;
    if (event.key === meta.growKey) {
      nextSize = clampSize(currentRendered + delta, min, effectiveMax);
    } else if (event.key === meta.shrinkKey) {
      nextSize = clampSize(currentRendered - delta, min, effectiveMax);
    } else if (event.key === 'Home') {
      nextSize = min;
    } else if (event.key === 'End') {
      nextSize = effectiveMax;
    } else if (event.key === 'Enter') {
      nextSize = clampSize(defaultValue, min, effectiveMax);
    }

    if (nextSize === null) {
      return;
    }
    event.preventDefault();
    applyCssVar(container, cssVar, nextSize);
    if (nextSize !== value) {
      onCommit(nextSize);
    }
  };

  return {
    axis: meta.axis,
    ariaOrientation: meta.ariaOrientation,
    handleRef,
    isResizing,
    separatorHandlers: {
      onDoubleClick: handleDoubleClick,
      onKeyDown: handleKeyDown,
      onLostPointerCapture: handleLostPointerCapture,
      onPointerCancel: handlePointerCancel,
      onPointerDown: handlePointerDown,
      onPointerMove: handlePointerMove,
      onPointerUp: handlePointerUp,
    },
  };
};
