import { Card } from '@heroui/react';
import { useReducedMotion } from 'motion/react';
import { useId, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Area, AreaChart, CartesianGrid, Tooltip, XAxis, YAxis } from 'recharts';

import { CHART_COLORS, ChartContainer } from '@/components/ChartContainer';
import { ChartTooltip } from '@/components/ChartTooltip';
import { IconBadge } from '@/components/IconBadge';
import { cn } from '@/lib/tv';
import type { AnalyticsMetrics } from '@moelian/contracts/admin';

import { formatMetricCount, formatShortSiteDate, hasReadingTrendActivity } from './format';

export interface ChartPortalCardProps {
  readonly icon: ReactNode;
  readonly title: string;
  readonly titleSuffix?: ReactNode;
  readonly headerAction?: ReactNode;
  readonly portalTestId: string;
  readonly compact?: boolean;
  readonly children: (portalContainer: HTMLDivElement | null) => ReactNode;
}

export const ChartPortalCard = ({
  icon,
  title,
  titleSuffix,
  headerAction,
  portalTestId,
  compact = false,
  children,
}: ChartPortalCardProps) => {
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null);

  return (
    <div className="relative h-full min-w-0">
      <Card className="h-full overflow-hidden border border-border/80 bg-surface">
        <Card.Header
          className={cn(
            'flex flex-row flex-wrap items-center justify-between gap-2.5',
            compact && 'px-4 pt-3.5 pb-1',
          )}
        >
          <div className="flex min-w-0 items-center gap-2">
            <IconBadge icon={icon} size="sm" tone="accent" />
            <Card.Title className={compact ? 'text-sm' : undefined}>{title}</Card.Title>
            {titleSuffix}
          </div>
          {headerAction}
        </Card.Header>
        <Card.Content className={compact ? 'px-3 pt-1 pb-3' : undefined}>
          {children(portalContainer)}
        </Card.Content>
      </Card>

      <div
        ref={setPortalContainer}
        className="pointer-events-none absolute inset-0 z-30 overflow-visible"
        data-testid={portalTestId}
      />
    </div>
  );
};

interface ReadingTrendDatum extends Pick<
  AnalyticsMetrics,
  'detailViews' | 'chapterViews' | 'completions'
> {
  readonly date: string;
}

type ReadingSeriesKey = 'detailViews' | 'chapterViews' | 'completions';

const READING_SERIES: ReadonlyArray<{
  readonly key: ReadingSeriesKey;
  readonly label: string;
  readonly color: string;
}> = [
  { key: 'detailViews', label: '详情访问', color: CHART_COLORS[0] },
  { key: 'chapterViews', label: '章节阅读', color: CHART_COLORS[1] },
  { key: 'completions', label: '章节读完', color: CHART_COLORS[2] },
];

const AREA_ANIMATION_MS = 420;
const DENSE_DOT_THRESHOLD = 14;

export interface ReadingTrendChartProps {
  readonly data: ReadonlyArray<ReadingTrendDatum>;
  readonly height: number;
  readonly loading: boolean;
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly portalContainer: HTMLDivElement | null;
}

export const ReadingTrendChart = ({
  data,
  height,
  loading,
  emptyTitle,
  emptyDescription,
  portalContainer,
}: ReadingTrendChartProps) => {
  const shouldReduceMotion = useReducedMotion();
  const gradientPrefix = useId();
  const [hiddenKeys, setHiddenKeys] = useState<ReadonlySet<ReadingSeriesKey>>(() => new Set());
  const animateChart = shouldReduceMotion !== true;
  const chartData = useMemo(() => [...data], [data]);
  const showPoints = data.length <= DENSE_DOT_THRESHOLD;

  const toggleSeries = (key: ReadingSeriesKey): void => {
    setHiddenKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else if (next.size < READING_SERIES.length - 1) {
        next.add(key);
      }
      return next;
    });
  };

  return (
    <div className="flex flex-col gap-2">
      <ChartContainer
        empty={!hasReadingTrendActivity(data)}
        emptyDescription={emptyDescription}
        emptyTitle={emptyTitle}
        height={height}
        loading={loading}
      >
        <AreaChart data={chartData} margin={{ top: 10, right: 10, left: -10, bottom: 2 }}>
          <defs>
            {READING_SERIES.map((series) => (
              <linearGradient
                key={series.key}
                id={`${gradientPrefix}-${series.key}`}
                x1="0"
                x2="0"
                y1="0"
                y2="1"
              >
                <stop offset="0%" stopColor={series.color} stopOpacity={0.2} />
                <stop offset="90%" stopColor={series.color} stopOpacity={0.01} />
                <stop offset="100%" stopColor={series.color} stopOpacity={0} />
              </linearGradient>
            ))}
          </defs>
          <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            axisLine={false}
            dataKey="date"
            minTickGap={18}
            stroke="var(--chart-axis)"
            tick={{ fontSize: 11 }}
            tickFormatter={formatShortSiteDate}
            tickLine={false}
          />
          <YAxis
            allowDecimals={false}
            axisLine={false}
            stroke="var(--chart-axis)"
            tick={{ fontSize: 11 }}
            tickLine={false}
            width={44}
          />
          <Tooltip
            content={
              <ChartTooltip valueFormatter={(val) => `${formatMetricCount(Number(val))} 次`} />
            }
            cursor={{ stroke: 'var(--border)', strokeDasharray: '3 3', strokeWidth: 1 }}
            portal={portalContainer}
          />
          {READING_SERIES.map((series) => {
            const hidden = hiddenKeys.has(series.key);
            return (
              <Area
                key={series.key}
                activeDot={{
                  fill: series.color,
                  r: 4.5,
                  stroke: 'var(--surface)',
                  strokeWidth: 2,
                }}
                animationDuration={AREA_ANIMATION_MS}
                animationEasing="ease-out"
                dataKey={series.key}
                dot={
                  showPoints
                    ? { fill: 'var(--surface)', r: 2.5, stroke: series.color, strokeWidth: 1.75 }
                    : false
                }
                fill={`url(#${gradientPrefix}-${series.key})`}
                hide={hidden}
                isAnimationActive={animateChart}
                name={series.label}
                stroke={series.color}
                strokeWidth={2}
                type="monotone"
              />
            );
          })}
        </AreaChart>
      </ChartContainer>

      {!loading && hasReadingTrendActivity(data) ? (
        <div className="flex flex-wrap items-center justify-center gap-2">
          {READING_SERIES.map((series) => {
            const hidden = hiddenKeys.has(series.key);
            return (
              <button
                key={series.key}
                aria-pressed={!hidden}
                className={cn(
                  `
                    inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs
                    transition-colors
                    focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                  `,
                  hidden
                    ? 'border-border/50 bg-transparent text-muted/55 line-through'
                    : `
                      border-border/75 bg-surface-secondary/65 text-foreground
                      hover:bg-surface-secondary
                    `,
                )}
                type="button"
                onClick={() => toggleSeries(series.key)}
              >
                <span
                  aria-hidden="true"
                  className="size-2 shrink-0 rounded-full"
                  style={{ backgroundColor: series.color, opacity: hidden ? 0.35 : 1 }}
                />
                <span>{series.label}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
};
