import { cn, tv } from '@/lib/tv';

import type { UseEdgeResizeOptions } from './useEdgeResize';
import { useEdgeResize } from './useEdgeResize';

export type { ResizeEdge } from './useEdgeResize';

const resizeHandleVariants = tv({
  slots: {
    root: `
      group relative z-20 flex shrink-0 touch-none items-center justify-center bg-separator/80
      outline-none select-none
    `,
    hitArea: 'absolute',
    line: `
      pointer-events-none absolute origin-center transition-[scale,opacity,background-color]
      duration-state ease-out
      motion-reduce:transition-colors
    `,
    grip: `
      pointer-events-none absolute top-1/2 left-1/2 -translate-1/2 rounded-full
      transition-[opacity,background-color] duration-state ease-out
    `,
  },
  variants: {
    axis: {
      x: {
        root: 'w-px cursor-col-resize',
        line: 'inset-y-0 left-1/2 w-1 -translate-x-1/2',
        grip: 'h-9 w-1',
      },
      y: {
        root: 'h-px cursor-row-resize',
        line: 'inset-x-0 top-1/2 h-1 -translate-y-1/2',
        grip: 'h-1 w-9',
      },
    },
    resizing: {
      true: {
        line: 'bg-accent opacity-100',
        grip: 'bg-accent opacity-100',
      },
      false: {
        line: `
          bg-accent/45 opacity-0
          group-focus-visible:bg-accent/80 group-focus-visible:opacity-100
          mouse:group-hover:opacity-100
        `,
        grip: `
          bg-accent/65 opacity-0
          group-focus-visible:bg-accent group-focus-visible:opacity-100 group-focus-visible:ring-2
          group-focus-visible:ring-focus/45
          mouse:group-hover:opacity-100
        `,
      },
    },
    edge: {
      right: {
        hitArea: 'inset-y-0 -right-2 -left-0.5',
      },
      left: {
        hitArea: 'inset-y-0 -right-0.5 -left-2',
      },
      bottom: {
        hitArea: 'inset-x-0 -top-0.5 -bottom-2',
      },
      top: {
        hitArea: 'inset-x-0 -top-2 -bottom-0.5',
      },
    },
  },
  compoundVariants: [
    {
      axis: 'x',
      resizing: true,
      class: {
        line: 'scale-x-100',
      },
    },
    {
      axis: 'x',
      resizing: false,
      class: {
        line: `
          scale-x-25
          group-focus-visible:scale-x-50
          mouse:group-hover:scale-x-50
        `,
      },
    },
    {
      axis: 'y',
      resizing: true,
      class: {
        line: 'scale-y-100',
      },
    },
    {
      axis: 'y',
      resizing: false,
      class: {
        line: `
          scale-y-25
          group-focus-visible:scale-y-50
          mouse:group-hover:scale-y-50
        `,
      },
    },
  ],
});

export interface ResizeHandleProps extends UseEdgeResizeOptions {
  'aria-label': string;
  className?: string;
  testId?: string;
}

/** 1D 边缘拖拽分割线组件；交互状态机由 useEdgeResize 驱动，本文件仅负责统一视觉呈现。 */
export const ResizeHandle = ({
  'aria-label': ariaLabel,
  className,
  testId,
  ...resizeOptions
}: ResizeHandleProps) => {
  const { axis, ariaOrientation, handleRef, isResizing, separatorHandlers } =
    useEdgeResize(resizeOptions);
  const slots = resizeHandleVariants({ axis, edge: resizeOptions.edge, resizing: isResizing });

  return (
    <div
      ref={handleRef}
      aria-label={ariaLabel}
      aria-orientation={ariaOrientation}
      aria-valuemax={resizeOptions.max}
      aria-valuemin={resizeOptions.min}
      aria-valuenow={Math.round(resizeOptions.value)}
      className={cn(slots.root(), className)}
      data-resizing={isResizing ? '' : undefined}
      data-testid={testId}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- WAI-ARIA Window Splitter 需内部承载非对称热区与视觉细线，无法使用空元素 hr
      role="separator"
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- WAI-ARIA Window Splitter 交互式分隔条需支持键盘聚焦拖拽
      tabIndex={0}
      {...separatorHandlers}
    >
      <span aria-hidden="true" className={slots.hitArea()} />
      <span aria-hidden="true" className={slots.line()} />
      <span aria-hidden="true" className={slots.grip()} />
    </div>
  );
};
