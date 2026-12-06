import { TrendingUp } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import { useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, Tooltip, XAxis, YAxis } from 'recharts';

import { CHART_COLORS, ChartContainer } from '@/components/ChartContainer';
import { ChartTooltip } from '@/components/ChartTooltip';
import { StatusBadge } from '@/components/StatusBadge';
import {
  formatShortSiteDate,
  formatStayAxisTick,
  formatStayDuration,
  hasStayActivity,
} from '@/features/analytics/format';
import { ChartPortalCard, ReadingTrendChart } from '@/features/analytics/ReadingTrendChart';
import { MOTION_CHART_DURATION_MS } from '@/lib/motion';
import { cn } from '@/lib/tv';
import type { AnalyticsDay } from '@moelian/contracts/admin';

type TrendViewMode = 'reading' | 'stay';

export interface OverviewTrendCardProps {
  readonly trend: ReadonlyArray<AnalyticsDay>;
  readonly loading: boolean;
}

const VIEW_TABS: ReadonlyArray<{ readonly value: TrendViewMode; readonly label: string }> = [
  { value: 'reading', label: '阅读趋势' },
  { value: 'stay', label: '平均停留（全站）' },
];

const CHART_HEIGHT = 280;

export const OverviewTrendCard = ({ trend, loading }: OverviewTrendCardProps) => {
  const shouldReduceMotion = useReducedMotion();
  const [viewMode, setViewMode] = useState<TrendViewMode>('reading');
  const animateChart = shouldReduceMotion !== true;
  const stayEmpty = !hasStayActivity(trend);
  const showSinglePointDot = trend.length <= 1 ? { r: 3 } : false;

  const viewSwitcher = (
    <div
      aria-label="趋势视图切换"
      className="inline-flex rounded-xl border border-border/80 bg-surface-secondary p-1"
      role="tablist"
    >
      {VIEW_TABS.map((tab) => {
        const active = viewMode === tab.value;
        return (
          <button
            key={tab.value}
            aria-selected={active}
            className={cn(
              `
                rounded-lg px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors
                focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
              `,
              active
                ? 'bg-surface text-foreground shadow-xs'
                : `
                  text-muted
                  hover:text-foreground
                `,
            )}
            role="tab"
            type="button"
            onClick={() => setViewMode(tab.value)}
          >
            {tab.label}
          </button>
        );
      })}
    </div>
  );

  return (
    <ChartPortalCard
      headerAction={viewSwitcher}
      icon={<TrendingUp strokeWidth={1.75} />}
      portalTestId="overview-trend-tooltip-portal"
      title="阅读趋势"
      titleSuffix={viewMode === 'stay' ? <StatusBadge tone="neutral">全站口径</StatusBadge> : null}
    >
      {(portalContainer) =>
        viewMode === 'reading' ? (
          <ReadingTrendChart
            data={trend}
            emptyDescription="调整筛选时间或等待新的主站阅读记录产生。"
            emptyTitle="当前筛选下暂无阅读趋势数据"
            height={CHART_HEIGHT}
            loading={loading}
            portalContainer={portalContainer}
          />
        ) : (
          <ChartContainer
            empty={stayEmpty}
            emptyDescription="等待主站上报新的活跃停留事件后即可绘制趋势。"
            emptyTitle="所选时间窗内暂无停留时长采样"
            height={CHART_HEIGHT}
            loading={loading}
          >
            <LineChart data={[...trend]} margin={{ top: 10, right: 12, left: -4, bottom: 4 }}>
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
                axisLine={false}
                stroke="var(--chart-axis)"
                tick={{ fontSize: 12 }}
                tickFormatter={formatStayAxisTick}
                tickLine={false}
              />
              <Tooltip
                content={<ChartTooltip valueFormatter={(val) => formatStayDuration(Number(val))} />}
                portal={portalContainer}
              />
              <Legend iconType="circle" wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
              <Line
                activeDot={{ r: 4 }}
                animationDuration={MOTION_CHART_DURATION_MS}
                connectNulls={false}
                dataKey="averageStayMs"
                dot={showSinglePointDot}
                isAnimationActive={animateChart}
                name="平均停留"
                stroke={CHART_COLORS[3]}
                strokeWidth={2}
                type="monotone"
              />
            </LineChart>
          </ChartContainer>
        )
      }
    </ChartPortalCard>
  );
};
