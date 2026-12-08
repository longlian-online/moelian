import { Card, Skeleton, Tooltip } from '@heroui/react';
import { Info, Minus, TrendingDown, TrendingUp } from 'lucide-react';
import { useId } from 'react';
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

interface StatCardSparkline {
  readonly data: ReadonlyArray<number>;
  readonly stroke?: string;
}

export interface StatCardProps {
  readonly label: string;
  readonly value: string | number;
  readonly icon: ReactNode;
  readonly tone?: IconBadgeTone;
  readonly hint?: string;
  readonly trend?: StatCardTrend;
  readonly progress?: StatCardProgress;
  readonly sparkline?: StatCardSparkline;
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

const SPARKLINE_WIDTH = 76;
const SPARKLINE_HEIGHT = 26;
const SPARKLINE_PAD_Y = 3;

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

const buildSparklinePaths = (
  data: ReadonlyArray<number>,
): { readonly line: string; readonly area: string } | null => {
  if (data.length < 2) {
    return null;
  }
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min;
  const usableHeight = SPARKLINE_HEIGHT - SPARKLINE_PAD_Y * 2;
  const stepX = SPARKLINE_WIDTH / (data.length - 1);

  const points = data.map((val, index) => {
    const x = Number((index * stepX).toFixed(1));
    const ratio = span === 0 ? 0.5 : (val - min) / span;
    const y = Number((SPARKLINE_HEIGHT - SPARKLINE_PAD_Y - ratio * usableHeight).toFixed(1));
    return { x, y };
  });

  const line = points
    .map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x},${point.y}`)
    .join(' ');
  const first = points[0];
  const last = points.at(-1);
  if (first === undefined || last === undefined) {
    return null;
  }
  const area = `${line} L${last.x},${SPARKLINE_HEIGHT} L${first.x},${SPARKLINE_HEIGHT} Z`;
  return { line, area };
};

const MiniSparkline = ({ data, stroke = 'var(--chart-1)' }: StatCardSparkline) => {
  const gradientId = useId();
  const paths = buildSparklinePaths(data);
  if (paths === null) {
    return null;
  }

  return (
    <svg
      aria-hidden="true"
      className="h-6.5 w-19 shrink-0 overflow-visible"
      viewBox={`0 0 ${SPARKLINE_WIDTH} ${SPARKLINE_HEIGHT}`}
    >
      <defs>
        <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.24" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={paths.area} fill={`url(#${gradientId})`} />
      <path
        d={paths.line}
        fill="none"
        stroke={stroke}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.75"
      />
    </svg>
  );
};

export const StatCard = ({
  label,
  value,
  icon,
  tone = 'accent',
  hint,
  trend,
  progress,
  sparkline,
  footnote,
  className,
}: StatCardProps) => {
  const trendDirection = trend?.direction ?? 'flat';
  const clampedPercent = progress === undefined ? 0 : clampPercent(progress.percent);
  const hasFooter = progress !== undefined || trend !== undefined || footnote !== undefined;

  return (
    <Card className={cn('flex flex-col border border-border/80 bg-surface p-4', className)}>
      <div className="flex h-8 shrink-0 items-center justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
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

      <div className="mt-2.5 flex h-8 shrink-0 items-end justify-between gap-3">
        <p className="text-2xl/none font-semibold tracking-tight text-foreground tabular-nums">
          {typeof value === 'number' ? value.toLocaleString('zh-CN') : value}
        </p>
        {sparkline !== undefined ? <MiniSparkline {...sparkline} /> : null}
      </div>

      {hasFooter ? (
        <div className="mt-3 flex min-h-6.5 flex-1 flex-col justify-end gap-1.5">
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
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted tabular-nums">
              {footnote}
            </div>
          ) : null}
        </div>
      ) : null}
    </Card>
  );
};

export interface StatCardSkeletonProps {
  readonly withSparkline?: boolean;
  readonly className?: string;
}

export const StatCardSkeleton = ({ withSparkline = false, className }: StatCardSkeletonProps) => (
  <Card className={cn('flex flex-col border border-border/80 bg-surface p-4', className)}>
    <div className="flex h-8 shrink-0 items-center justify-between gap-2.5">
      <Skeleton className="h-3.5 w-20 rounded-md" />
      <Skeleton className="size-8 rounded-xl" />
    </div>
    <div className="mt-2.5 flex h-8 shrink-0 items-end justify-between gap-3">
      <Skeleton className="h-6 w-20 rounded-md" />
      {withSparkline ? <Skeleton className="h-6 w-19 rounded-md" /> : null}
    </div>
    <div className="mt-3 flex min-h-6.5 flex-1 items-end">
      <Skeleton className="h-3.5 w-28 rounded-md" />
    </div>
  </Card>
);
