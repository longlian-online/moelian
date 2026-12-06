import { Tooltip } from '@heroui/react';

import { StatusBadge } from '@/components/StatusBadge';
import type { StatusBadgeTone } from '@/components/StatusBadge';
import { cn } from '@/lib/tv';

const DEFAULT_MAX_VISIBLE = 2;
const DEFAULT_TOOLTIP_DELAY_MS = 180;

interface OverflowBadgeItem {
  readonly id: string | number;
  readonly label: string;
  readonly tone?: StatusBadgeTone;
}

export interface OverflowBadgeListProps {
  readonly items: ReadonlyArray<OverflowBadgeItem>;
  readonly maxVisible?: number;
  readonly emptyLabel?: string;
  readonly className?: string;
}

export const OverflowBadgeList = ({
  items,
  maxVisible = DEFAULT_MAX_VISIBLE,
  emptyLabel = '未设标签',
  className,
}: OverflowBadgeListProps) => {
  if (items.length === 0) {
    return <span className="text-xs whitespace-nowrap text-muted/70">{emptyLabel}</span>;
  }

  const visibleItems = items.slice(0, maxVisible);
  const overflowItems = items.slice(maxVisible);

  return (
    <div className={cn('flex min-w-0 flex-nowrap items-center gap-1 overflow-hidden', className)}>
      {visibleItems.map((item) => (
        <StatusBadge
          key={item.id}
          className="max-w-20 min-w-0 whitespace-nowrap"
          tone={item.tone ?? 'neutral'}
        >
          <span className="truncate">{item.label}</span>
        </StatusBadge>
      ))}
      {overflowItems.length > 0 ? (
        <Tooltip delay={DEFAULT_TOOLTIP_DELAY_MS}>
          <Tooltip.Trigger className="inline-flex shrink-0" role="presentation" tabIndex={-1}>
            <StatusBadge className="whitespace-nowrap tabular-nums" tone="neutral">
              +{overflowItems.length}
            </StatusBadge>
          </Tooltip.Trigger>
          <Tooltip.Content showArrow>
            <Tooltip.Arrow />
            <p className="max-w-60 text-xs/relaxed">
              {overflowItems.map((item) => item.label).join('、')}
            </p>
          </Tooltip.Content>
        </Tooltip>
      ) : null}
    </div>
  );
};
