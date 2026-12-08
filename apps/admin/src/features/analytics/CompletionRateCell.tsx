import { cn } from '@/lib/tv';

import { clampCompletionRatePercent, formatCompletionRate } from './format';

export interface CompletionRateCellProps {
  readonly value: number | null;
  readonly className?: string;
}

export const CompletionRateCell = ({ value, className }: CompletionRateCellProps) => {
  if (value === null || !Number.isFinite(value)) {
    return <span className={cn('text-muted tabular-nums', className)}>-</span>;
  }

  const percent = clampCompletionRatePercent(value);

  return (
    <div className={cn('inline-flex items-center gap-2 whitespace-nowrap tabular-nums', className)}>
      <span
        aria-hidden="true"
        className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-surface-tertiary"
      >
        <span className="block h-full rounded-full bg-accent" style={{ width: `${percent}%` }} />
      </span>
      <span className="min-w-11 text-right text-xs font-medium text-foreground">
        {formatCompletionRate(value)}
      </span>
    </div>
  );
};
