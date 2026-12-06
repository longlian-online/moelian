import { BookOpen, CircleCheck, Clock, Eye } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import { useId, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Area, AreaChart, CartesianGrid, ReferenceLine, Tooltip, XAxis, YAxis } from 'recharts';
import type { MouseHandlerDataParam } from 'recharts';

import { CHART_COLORS, ChartContainer } from '@/components/ChartContainer';
import { ChartTooltip } from '@/components/ChartTooltip';
import type { ChartTooltipPayloadItem } from '@/components/ChartTooltip';
import { StatusBadge } from '@/components/StatusBadge';
import {
  formatCompletionRate,
  formatMetricCount,
  formatShortSiteDate,
  formatStayAxisTick,
  formatStayDuration,
  hasStayActivity,
} from '@/features/analytics/format';
import { ChartPortalCard } from '@/features/analytics/ReadingTrendChart';
import type { AnalyticsDay, AnalyticsOverviewOutput } from '@moelian/contracts/admin';

export interface OverviewTrendCardProps {
  readonly trend: ReadonlyArray<AnalyticsDay>;
  readonly overview?: AnalyticsOverviewOutput['overview'];
  readonly loading: boolean;
}

type TrendMetricKey = 'detailViews' | 'chapterViews' | 'completions' | 'averageStayMs';

interface HoveredTrendState {
  readonly sourceKey: TrendMetricKey;
  readonly date: string;
}

interface LinkedReadout {
  readonly date: string;
  readonly value: string;
}

interface TrendMetricPanelProps {
  readonly icon: ReactNode;
  readonly title: string;
  readonly titleSuffix?: ReactNode;
  readonly summaryLabel?: string;
  readonly linkedReadout: LinkedReadout | null;
  readonly showTooltipPopover: boolean;
  readonly portalTestId: string;
  readonly data: Array<AnalyticsDay>;
  readonly dataKey: TrendMetricKey;
  readonly seriesName: string;
  readonly color: string;
  readonly averageValue: number | null;
  readonly loading: boolean;
  readonly empty: boolean;
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly animate: boolean;
  readonly connectNulls?: boolean;
  readonly yAxisTickFormatter?: (value: number) => string;
  readonly valueFormatter: (value: number | string, item: ChartTooltipPayloadItem) => string;
  readonly onHoverDate: (sourceKey: TrendMetricKey, date: string) => void;
  readonly onLeavePanel: (sourceKey: TrendMetricKey) => void;
}

const OVERVIEW_SYNC_ID = 'overview-trend';
const PANEL_CHART_HEIGHT = 186;
const PANEL_ANIMATION_MS = 420;
const DENSE_DOT_THRESHOLD = 14;

const renderNoTooltipContent = (): null => null;

const formatCountTooltipValue = (value: number | string): string =>
  `${formatMetricCount(Number(value))} 次`;

const formatStayTooltipValue = (value: number | string): string =>
  formatStayDuration(Number(value));

const formatLinkedMetricValue = (day: AnalyticsDay, key: TrendMetricKey): string => {
  if (key === 'averageStayMs') {
    return formatStayDuration(day.averageStayMs);
  }
  return `${formatMetricCount(day[key])} 次`;
};

const computeCountAverage = (
  trend: ReadonlyArray<AnalyticsDay>,
  key: 'detailViews' | 'chapterViews' | 'completions',
): number | null => {
  if (trend.length === 0) {
    return null;
  }
  const total = trend.reduce((sum, day) => sum + day[key], 0);
  return total > 0 ? total / trend.length : null;
};

const computeStayAverage = (trend: ReadonlyArray<AnalyticsDay>): number | null => {
  const valid = trend
    .map((day) => day.averageStayMs)
    .filter((value): value is number => value !== null);
  if (valid.length === 0) {
    return null;
  }
  return valid.reduce((sum, value) => sum + value, 0) / valid.length;
};

const TrendMetricPanel = ({
  icon,
  title,
  titleSuffix,
  summaryLabel,
  linkedReadout,
  showTooltipPopover,
  portalTestId,
  data,
  dataKey,
  seriesName,
  color,
  averageValue,
  loading,
  empty,
  emptyTitle,
  emptyDescription,
  animate,
  connectNulls = true,
  yAxisTickFormatter,
  valueFormatter,
  onHoverDate,
  onLeavePanel,
}: TrendMetricPanelProps) => {
  const gradientId = useId();
  const showPoints = data.length <= DENSE_DOT_THRESHOLD;

  const handleChartMouseMove = (state: MouseHandlerDataParam): void => {
    if (state.isTooltipActive && typeof state.activeLabel === 'string') {
      onHoverDate(dataKey, state.activeLabel);
    }
  };

  const handleChartMouseLeave = (): void => {
    onLeavePanel(dataKey);
  };

  const headerAction =
    !empty && linkedReadout !== null ? (
      <span
        className="
          inline-flex items-center gap-1.5 rounded-full bg-surface-secondary/90 px-2 py-0.5 text-xs
          tabular-nums
        "
        data-testid={`overview-linked-readout-${dataKey}`}
      >
        <span
          aria-hidden="true"
          className="size-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: color }}
        />
        <span className="text-muted">{formatShortSiteDate(linkedReadout.date)}</span>
        <span className="font-semibold text-foreground">{linkedReadout.value}</span>
      </span>
    ) : summaryLabel !== undefined ? (
      <span className="text-xs font-medium text-muted tabular-nums">{summaryLabel}</span>
    ) : null;

  return (
    <ChartPortalCard
      compact
      headerAction={headerAction}
      icon={icon}
      portalTestId={portalTestId}
      title={title}
      titleSuffix={titleSuffix}
    >
      {(portalContainer) => (
        <ChartContainer
          empty={empty}
          emptyDescription={emptyDescription}
          emptyTitle={emptyTitle}
          height={PANEL_CHART_HEIGHT}
          loading={loading}
        >
          <AreaChart
            data={data}
            margin={{ top: 10, right: 10, left: -10, bottom: 0 }}
            syncId={OVERVIEW_SYNC_ID}
            onMouseLeave={handleChartMouseLeave}
            onMouseMove={handleChartMouseMove}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor={color} stopOpacity={0.26} />
                <stop offset="85%" stopColor={color} stopOpacity={0.03} />
                <stop offset="100%" stopColor={color} stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke="var(--chart-grid)" strokeDasharray="3 3" vertical={false} />
            <XAxis
              axisLine={false}
              dataKey="date"
              minTickGap={20}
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
              tickFormatter={yAxisTickFormatter}
              tickLine={false}
              width={44}
            />
            {averageValue !== null ? (
              <ReferenceLine
                stroke={color}
                strokeDasharray="4 4"
                strokeOpacity={0.45}
                y={averageValue}
              />
            ) : null}
            <Tooltip
              content={
                showTooltipPopover ? (
                  <ChartTooltip valueFormatter={valueFormatter} />
                ) : (
                  renderNoTooltipContent
                )
              }
              cursor={{
                stroke: 'var(--muted)',
                strokeDasharray: '3 3',
                strokeOpacity: 0.45,
                strokeWidth: 1,
              }}
              portal={portalContainer}
            />
            <Area
              activeDot={{
                fill: color,
                r: 4.5,
                stroke: 'var(--surface)',
                strokeWidth: 2,
              }}
              animationDuration={PANEL_ANIMATION_MS}
              animationEasing="ease-out"
              connectNulls={connectNulls}
              dataKey={dataKey}
              dot={
                showPoints
                  ? { fill: 'var(--surface)', r: 2.5, stroke: color, strokeWidth: 1.75 }
                  : false
              }
              fill={`url(#${gradientId})`}
              isAnimationActive={animate}
              name={seriesName}
              stroke={color}
              strokeWidth={2}
              type="monotone"
            />
          </AreaChart>
        </ChartContainer>
      )}
    </ChartPortalCard>
  );
};

export const OverviewTrendCard = ({ trend, overview, loading }: OverviewTrendCardProps) => {
  const shouldReduceMotion = useReducedMotion();
  const animateChart = shouldReduceMotion !== true;
  const chartData = useMemo(() => [...trend], [trend]);
  const [hovered, setHovered] = useState<HoveredTrendState | null>(null);

  const hoveredDay = useMemo(
    () => (hovered === null ? null : (trend.find((day) => day.date === hovered.date) ?? null)),
    [hovered, trend],
  );

  const handleHoverDate = (sourceKey: TrendMetricKey, date: string): void => {
    setHovered((prev) =>
      prev?.sourceKey === sourceKey && prev.date === date ? prev : { sourceKey, date },
    );
  };

  const handleLeavePanel = (sourceKey: TrendMetricKey): void => {
    setHovered((prev) => (prev?.sourceKey === sourceKey ? null : prev));
  };

  const resolveLinkedReadout = (panelKey: TrendMetricKey): LinkedReadout | null => {
    if (hovered === null || hoveredDay === null || hovered.sourceKey === panelKey) {
      return null;
    }
    return {
      date: hoveredDay.date,
      value: formatLinkedMetricValue(hoveredDay, panelKey),
    };
  };

  const detailAvg = computeCountAverage(trend, 'detailViews');
  const chapterAvg = computeCountAverage(trend, 'chapterViews');
  const completionAvg = computeCountAverage(trend, 'completions');
  const stayAvg = computeStayAverage(trend);

  const detailEmpty = !trend.some((day) => day.detailViews > 0);
  const chapterEmpty = !trend.some((day) => day.chapterViews > 0);
  const completionEmpty = !trend.some((day) => day.completions > 0);
  const stayEmpty = !hasStayActivity(trend);

  return (
    <section
      aria-label="阅读趋势四联图"
      className="
        grid grid-cols-1 gap-4
        @2xl:grid-cols-2
      "
      data-testid="overview-trend-grid"
    >
      <TrendMetricPanel
        animate={animateChart}
        averageValue={detailAvg}
        color={CHART_COLORS[0]}
        data={chartData}
        dataKey="detailViews"
        empty={detailEmpty}
        emptyDescription="调整时间范围或等待新的作品访问记录。"
        emptyTitle="暂无详情访问趋势"
        icon={<Eye strokeWidth={1.75} />}
        linkedReadout={resolveLinkedReadout('detailViews')}
        loading={loading}
        portalTestId="overview-detail-tooltip-portal"
        seriesName="详情访问"
        showTooltipPopover={hovered === null || hovered.sourceKey === 'detailViews'}
        summaryLabel={
          detailAvg !== null ? `日均 ${formatMetricCount(Math.round(detailAvg))} 次` : undefined
        }
        title="详情访问趋势"
        valueFormatter={formatCountTooltipValue}
        onHoverDate={handleHoverDate}
        onLeavePanel={handleLeavePanel}
      />

      <TrendMetricPanel
        animate={animateChart}
        averageValue={chapterAvg}
        color={CHART_COLORS[1]}
        data={chartData}
        dataKey="chapterViews"
        empty={chapterEmpty}
        emptyDescription="调整时间范围或等待新的章节阅读记录。"
        emptyTitle="暂无章节阅读趋势"
        icon={<BookOpen strokeWidth={1.75} />}
        linkedReadout={resolveLinkedReadout('chapterViews')}
        loading={loading}
        portalTestId="overview-chapter-tooltip-portal"
        seriesName="章节阅读"
        showTooltipPopover={hovered === null || hovered.sourceKey === 'chapterViews'}
        summaryLabel={
          chapterAvg !== null ? `日均 ${formatMetricCount(Math.round(chapterAvg))} 次` : undefined
        }
        title="章节阅读趋势"
        valueFormatter={formatCountTooltipValue}
        onHoverDate={handleHoverDate}
        onLeavePanel={handleLeavePanel}
      />

      <TrendMetricPanel
        animate={animateChart}
        averageValue={completionAvg}
        color={CHART_COLORS[2]}
        data={chartData}
        dataKey="completions"
        empty={completionEmpty}
        emptyDescription="等待新的章节完读记录产生。"
        emptyTitle="暂无章节读完趋势"
        icon={<CircleCheck strokeWidth={1.75} />}
        linkedReadout={resolveLinkedReadout('completions')}
        loading={loading}
        portalTestId="overview-completion-tooltip-portal"
        seriesName="章节读完"
        showTooltipPopover={hovered === null || hovered.sourceKey === 'completions'}
        summaryLabel={
          overview?.completionRate !== undefined && overview.completionRate !== null
            ? `完读率 ${formatCompletionRate(overview.completionRate)}`
            : completionAvg !== null
              ? `日均 ${formatMetricCount(Math.round(completionAvg))} 次`
              : undefined
        }
        title="章节读完趋势"
        valueFormatter={formatCountTooltipValue}
        onHoverDate={handleHoverDate}
        onLeavePanel={handleLeavePanel}
      />

      <TrendMetricPanel
        animate={animateChart}
        averageValue={stayAvg}
        color={CHART_COLORS[3]}
        connectNulls={false}
        data={chartData}
        dataKey="averageStayMs"
        empty={stayEmpty}
        emptyDescription="等待主站上报新的活跃停留事件后绘制。"
        emptyTitle="暂无停留时长采样"
        icon={<Clock strokeWidth={1.75} />}
        linkedReadout={resolveLinkedReadout('averageStayMs')}
        loading={loading}
        portalTestId="overview-stay-tooltip-portal"
        seriesName="平均停留"
        showTooltipPopover={hovered === null || hovered.sourceKey === 'averageStayMs'}
        summaryLabel={
          stayAvg !== null ? `均值 ${formatStayDuration(Math.round(stayAvg))}` : undefined
        }
        title="平均活跃停留"
        titleSuffix={<StatusBadge tone="neutral">全站</StatusBadge>}
        valueFormatter={formatStayTooltipValue}
        yAxisTickFormatter={formatStayAxisTick}
        onHoverDate={handleHoverDate}
        onLeavePanel={handleLeavePanel}
      />
    </section>
  );
};
