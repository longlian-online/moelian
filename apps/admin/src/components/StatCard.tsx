import { Card, Tooltip } from '@heroui/react';
import { Info, Minus, TrendingDown, TrendingUp } from 'lucide-react';
import type { ReactNode } from 'react';

import { cn, tv } from '@/lib/tv';

import { IconBadge } from './IconBadge';
import type { IconBadgeTone } from './IconBadge';

type StatCardTrendDirection = 'up' | 'down' | 'flat';

interface StatCardTrend {
  readonly label: string;
  readonly direction?: StatCardTrendDirection;
}

interface StatCardProgress {
  readonly percent: number;
  readonly label: string;
}

export interface StatCardProps {
  readonly label: string;
  readonly value: string | number;
  readonly icon: ReactNode;
  readonly tone?: IconBadgeTone;
  readonly hint?: string;
  readonly trend?: StatCardTrend;
  readonly progress?: StatCardProgress;
  readonly footnote?: ReactNode;
  readonly className?: string;
}

const trendBadgeVariants = tv({
  base: 'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-medium tabular-nums',
  variants: {
    direction: {
      up: 'bg-success-soft text-success-soft-foreground',
      down: 'bg-danger-soft text-danger-soft-foreground',
      flat: 'bg-surface-secondary text-muted',
    },
  },
});

const progressBarVariants = tv({
  base: 'h-full rounded-full',
  variants: {
    tone: {
      neutral: 'bg-muted/70',
      accent: 'bg-accent',
      success: 'bg-success',
      warning: 'bg-warning',
      danger: 'bg-danger',
    },
  },
});

const clampPercent = (percent: number): number => Math.min(100, Math.max(0, percent));

const renderTrendIcon = (direction: StatCardTrendDirection) => {
  if (direction === 'up') {
    return <TrendingUp aria-hidden="true" className="size-3" />;
  }
  if (direction === 'down') {
    return <TrendingDown aria-hidden="true" className="size-3" />;
  }
  return <Minus aria-hidden="true" className="size-3" />;
};

export const StatCard = ({
  label,
  value,
  icon,
  tone = 'accent',
  hint,
  trend,
  progress,
  footnote,
  className,
}: StatCardProps) => {
  const trendDirection = trend?.direction ?? 'flat';
  const clampedPercent = progress === undefined ? 0 : clampPercent(progress.percent);

  return (
    <Card
      className={cn(
        'flex flex-col justify-between gap-3 border border-border/80 bg-surface p-4',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-1.5 pt-0.5">
          <span className="truncate text-xs font-medium text-muted">{label}</span>
          {hint ? (
            <Tooltip delay={150}>
              <Tooltip.Trigger
                aria-label={`${label}口径说明`}
                className="
                  inline-flex size-4 shrink-0 items-center justify-center rounded-full text-muted/75
                  transition-colors
                  hover:text-foreground
                "
              >
                <Info aria-hidden="true" className="size-3.5" />
              </Tooltip.Trigger>
              <Tooltip.Content showArrow>
                <Tooltip.Arrow />
                <p className="max-w-56 text-xs/relaxed">{hint}</p>
              </Tooltip.Content>
            </Tooltip>
          ) : null}
        </div>
        <IconBadge icon={icon} size="md" tone={tone} />
      </div>

      <div className="flex flex-col gap-2">
        <p className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
          {typeof value === 'number' ? value.toLocaleString('zh-CN') : value}
        </p>

        {progress ? (
          <div className="flex flex-col gap-1.5">
            <div className="h-1 w-full overflow-hidden rounded-full bg-surface-tertiary">
              <div
                className={progressBarVariants({ tone })}
                style={{
                  transform: `scaleX(${clampedPercent / 100})`,
                  transformOrigin: 'left',
                }}
              />
            </div>
            <p className="text-xs text-muted tabular-nums">{progress.label}</p>
          </div>
        ) : null}

        {trend ? (
          <div className="flex items-center gap-1.5">
            <span className={trendBadgeVariants({ direction: trendDirection })}>
              {renderTrendIcon(trendDirection)}
              <span>{trend.label}</span>
            </span>
          </div>
        ) : null}

        {footnote ? (
          <div className="flex items-center gap-1.5 text-xs text-muted tabular-nums">
            {footnote}
          </div>
        ) : null}
      </div>
    </Card>
  );
};
