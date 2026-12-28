import { Activity, TrendingUp } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import { useMemo } from 'react';
import { Bar, CartesianGrid, ComposedChart, Legend, Line, Tooltip, XAxis, YAxis } from 'recharts';

import { CHART_COLORS } from '@/components/chart/chart-colors';
import { ChartContainer } from '@/components/chart/ChartContainer';
import { ChartPortalCard } from '@/components/chart/ChartPortalCard';
import { ChartTooltip } from '@/components/chart/ChartTooltip';
import { formatChartAxisCount } from '@/lib/format';
import { MOTION_CHART_DURATION_MS } from '@/lib/motion';
import type { AnalyticsWorkDay } from '@moelian/contracts/admin';
import { ContentType } from '@moelian/contracts/common';

import {
  clampCompletionRatePercent,
  formatMetricCount,
  formatShortSiteDate,
  hasEngagementTrendActivity,
} from './format';
import { ReadingTrendChart } from './ReadingTrendChart';

export interface WorkAnalyticsTrendCardsProps {
  trend: Array<AnalyticsWorkDay>;
  contentType: ContentType;
  loading: boolean;
}

const CHART_HEIGHT = 250;

export const WorkAnalyticsTrendCards = ({
  trend,
  contentType,
  loading,
}: WorkAnalyticsTrendCardsProps) => {
  const shouldReduceMotion = useReducedMotion();
  const isNovel = contentType === ContentType.Novel;
  const animateChart = shouldReduceMotion !== true;
  const showSinglePointDot = trend.length <= 1 ? { r: 3 } : false;
  const engagementEmpty = !hasEngagementTrendActivity(trend, isNovel);

  const engagementSeries = useMemo(
    () =>
      trend.map((day) => ({
        date: day.date,
        completionRatePercent:
          day.completionRate === null
            ? null
            : Number(clampCompletionRatePercent(day.completionRate).toFixed(1)),
        shareClicks: day.shareClicks,
        quoteClicks: day.quoteClicks,
      })),
    [trend],
  );

  return (
    <div
      className="
        grid grid-cols-1 gap-4
        lg:grid-cols-2
      "
    >
      <ChartPortalCard
        icon={<TrendingUp strokeWidth={1.75} />}
        portalTestId="work-reading-tooltip-portal"
        title="阅读趋势"
      >
        {(portalContainer) => (
          <ReadingTrendChart
            data={trend}
            emptyDescription="调整筛选时间或等待新的读者访问记录产生。"
            emptyTitle="所选日期内暂无访问数据"
            height={CHART_HEIGHT}
            loading={loading}
            portalContainer={portalContainer}
          />
        )}
      </ChartPortalCard>

      <ChartPortalCard
        icon={<Activity strokeWidth={1.75} />}
        portalTestId="work-engagement-tooltip-portal"
        title="完读率与互动"
      >
        {(portalContainer) => (
          <ChartContainer
            empty={engagementEmpty}
            emptyDescription="调整筛选时间或等待新的读者互动与完读记录产生。"
            emptyTitle="所选日期内暂无访问数据"
            height={CHART_HEIGHT}
            loading={loading}
          >
            <ComposedChart
              data={engagementSeries}
              margin={{ top: 10, right: 4, left: 0, bottom: 4 }}
            >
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
                domain={[0, 100]}
                stroke="var(--chart-axis)"
                tick={{ fontSize: 12 }}
                tickFormatter={(value: number) => `${value}%`}
                tickLine={false}
                width={44}
                yAxisId="rate"
              />
              <YAxis
                allowDecimals={false}
                axisLine={false}
                orientation="right"
                stroke="var(--chart-axis)"
                tick={{ fontSize: 12 }}
                tickFormatter={formatChartAxisCount}
                tickLine={false}
                width={48}
                yAxisId="clicks"
              />
              <Tooltip
                content={
                  <ChartTooltip
                    valueFormatter={(val, item) =>
                      item.dataKey === 'completionRatePercent'
                        ? `${Number(val).toFixed(1)}%`
                        : `${formatMetricCount(Number(val))} 次`
                    }
                  />
                }
                cursor={{ fill: 'var(--surface-secondary)', fillOpacity: 0.45 }}
                portal={portalContainer}
              />
              <Legend iconType="circle" wrapperStyle={{ fontSize: '12px', paddingTop: '8px' }} />
              <Bar
                animationDuration={MOTION_CHART_DURATION_MS}
                barSize={14}
                dataKey="shareClicks"
                fill={CHART_COLORS[3]}
                isAnimationActive={animateChart}
                name="分享点击"
                radius={[4, 4, 0, 0]}
                yAxisId="clicks"
              />
              {isNovel ? (
                <Bar
                  animationDuration={MOTION_CHART_DURATION_MS}
                  barSize={14}
                  dataKey="quoteClicks"
                  fill={CHART_COLORS[4]}
                  isAnimationActive={animateChart}
                  name="选段点击"
                  radius={[4, 4, 0, 0]}
                  yAxisId="clicks"
                />
              ) : null}
              <Line
                activeDot={{ r: 4 }}
                animationDuration={MOTION_CHART_DURATION_MS}
                connectNulls={false}
                dataKey="completionRatePercent"
                dot={showSinglePointDot}
                isAnimationActive={animateChart}
                name="完读率"
                stroke={CHART_COLORS[0]}
                strokeWidth={2}
                type="monotone"
                yAxisId="rate"
              />
            </ComposedChart>
          </ChartContainer>
        )}
      </ChartPortalCard>
    </div>
  );
};
