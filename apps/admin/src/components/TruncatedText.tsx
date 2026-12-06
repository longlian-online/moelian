import { Tooltip } from '@heroui/react';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { cn } from '@/lib/tv';

const OVERFLOW_TOLERANCE_PX = 1;
const DEFAULT_TOOLTIP_DELAY_MS = 180;

export interface TruncatedTextProps {
  readonly text: string;
  readonly tooltip?: ReactNode;
  readonly lines?: 1 | 2;
  readonly className?: string;
  readonly wrapperClassName?: string;
  readonly tooltipClassName?: string;
  readonly children?: ReactNode;
}

const isElementOverflowing = (node: Element | null): boolean => {
  if (!(node instanceof HTMLElement)) {
    return false;
  }
  return (
    node.scrollWidth > node.clientWidth + OVERFLOW_TOLERANCE_PX ||
    node.scrollHeight > node.clientHeight + OVERFLOW_TOLERANCE_PX
  );
};

export const TruncatedText = ({
  text,
  tooltip,
  lines = 1,
  className,
  wrapperClassName,
  tooltipClassName,
  children,
}: TruncatedTextProps) => {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLDivElement | null>(null);

  const handleOpenChange = (nextOpen: boolean): void => {
    if (!nextOpen) {
      setOpen(false);
      return;
    }
    const triggerNode = triggerRef.current;
    const targetNode = triggerNode?.firstElementChild ?? triggerNode;
    if (isElementOverflowing(targetNode)) {
      setOpen(true);
    }
  };

  return (
    <Tooltip delay={DEFAULT_TOOLTIP_DELAY_MS} isOpen={open} onOpenChange={handleOpenChange}>
      <Tooltip.Trigger
        ref={triggerRef}
        className={cn('block max-w-full min-w-0', wrapperClassName)}
        role="presentation"
        tabIndex={-1}
      >
        {children ?? (
          <span className={cn(lines === 2 ? 'line-clamp-2' : 'block truncate', className)}>
            {text}
          </span>
        )}
      </Tooltip.Trigger>
      <Tooltip.Content showArrow>
        <Tooltip.Arrow />
        <p className={cn('max-w-72 text-xs/relaxed wrap-break-word', tooltipClassName)}>
          {tooltip ?? text}
        </p>
      </Tooltip.Content>
    </Tooltip>
  );
};
