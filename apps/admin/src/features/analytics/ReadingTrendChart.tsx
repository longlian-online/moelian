import { Card } from '@heroui/react';
import { useReducedMotion } from 'motion/react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { CartesianGrid, Legend, Line, LineChart, Tooltip, XAxis, YAxis } from 'recharts';

import { CHART_COLORS, ChartContainer } from '@/components/ChartContainer';
import { ChartTooltip } from '@/components/ChartTooltip';
import { IconBadge } from '@/components/IconBadge';
import { MOTION_CHART_DURATION_MS } from '@/lib/motion';
import type { AnalyticsMetrics } from '@moelian/contracts/admin';

import { formatMetricCount, formatShortSiteDate, hasReadingTrendActivity } from './format';

export interface ChartPortalCardProps {
  readonly icon: ReactNode;
  readonly title: string;
  readonly titleSuffix?: ReactNode;
  readonly headerAction?: ReactNode;
  readonly portalTestId: string;
  readonly children: (portalContainer: HTMLDivElement | null) => ReactNode;
}

export const ChartPortalCard = ({
  icon,
  title,
  titleSuffix,
  headerAction,
  portalTestId,
  children,
}: ChartPortalCardProps) => {
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null);

  return (
    <div className="relative">
      <Card className="overflow-hidden border border-border/80 bg-surface">
        <Card.Header className="flex flex-row flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <IconBadge icon={icon} size="sm" tone="accent" />
            <Card.Title>{title}</Card.Title>
            {titleSuffix}
          </div>
          {headerAction}
        </Card.Header>
        <Card.Content>{children(portalContainer)}</Card.Content>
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
  const animateChart = shouldReduceMotion !== true;
  const showSinglePointDot = data.length <= 1 ? { r: 3 } : false;

  return (
    <ChartContainer
      empty={!hasReadingTrendActivity(data)}
      emptyDescription={emptyDescription}
      emptyTitle={emptyTitle}
      height={height}
      loading={loading}
    >
      <LineChart data={[...data]} margin={{ top: 10, right: 12, left: -8, bottom: 4 }}>
        <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
        <XAxis
          axisLine={false}
          dataKey="date"
          minTickGap={18}
          stroke="var(--chart-axis)"
          tick={{ fontSize: 12 }}
          tickFormatter={formatShortSiteDate}
          tickLine={false}
        />
        <YAxis
          allowDecimals={false}
          axisLine={false}
          stroke="var(--chart-axis)"
          tick={{ fontSize: 12 }}
          tickLine={false}
        />
        <Tooltip
          content={
            <ChartTooltip valueFormatter={(val) => `${formatMetricCount(Number(val))} 次`} />
          }
          portal={portalContainer}
        />
        <Legend iconType="circle" wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
        <Line
          activeDot={{ r: 4 }}
          animationDuration={MOTION_CHART_DURATION_MS}
          dataKey="detailViews"
          dot={showSinglePointDot}
          isAnimationActive={animateChart}
          name="详情访问"
          stroke={CHART_COLORS[0]}
          strokeWidth={2}
          type="monotone"
        />
        <Line
          activeDot={{ r: 4 }}
          animationDuration={MOTION_CHART_DURATION_MS}
          dataKey="chapterViews"
          dot={showSinglePointDot}
          isAnimationActive={animateChart}
          name="章节阅读"
          stroke={CHART_COLORS[1]}
          strokeWidth={2}
          type="monotone"
        />
        <Line
          activeDot={{ r: 4 }}
          animationDuration={MOTION_CHART_DURATION_MS}
          dataKey="completions"
          dot={showSinglePointDot}
          isAnimationActive={animateChart}
          name="章节读完"
          stroke={CHART_COLORS[2]}
          strokeWidth={2}
          type="monotone"
        />
      </LineChart>
    </ChartContainer>
  );
};
