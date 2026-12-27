import { Button, Card, Drawer, Skeleton, Tooltip } from '@heroui/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Info,
  Layers,
  TrendingUp,
} from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import { useState } from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  Tooltip as RechartsTooltip,
  ReferenceLine,
  XAxis,
  YAxis,
} from 'recharts';

import { CHART_COLORS } from '@/components/chart/chart-colors';
import { ChartContainer } from '@/components/chart/ChartContainer';
import { ChartPortalCard } from '@/components/chart/ChartPortalCard';
import { ChartTooltip } from '@/components/chart/ChartTooltip';
import { ErrorState } from '@/components/ErrorState';
import { IconBadge } from '@/components/IconBadge';
import { StatusBadge } from '@/components/StatusBadge';
import { MOTION_CHART_DURATION_MS } from '@/lib/motion';
import { cn } from '@/lib/tv';
import type {
  AdminRecommendationChannelMetrics,
  AdminRecommendationDiagnostic,
  AdminRecommendationMetricsOutput,
  AdminRecommendationPositionBucketItem,
  RecommendationMetricsRange,
} from '@moelian/contracts/admin';
import { formatSiteDateTime, SITE_TIME_ZONE } from '@moelian/contracts/common';
import type { RecommendationScope } from '@moelian/contracts/common';

import { buildRecommendationMetricsQueryOptions } from './search';

export interface RecommendationMetricsTabProps {
  range: RecommendationMetricsRange;
  scope: RecommendationScope;
  onRangeChange: (nextRange: RecommendationMetricsRange) => void;
  onScopeChange: (nextScope: RecommendationScope) => void;
}

type TrendMetricKey = 'ctr' | 'impressions' | 'readRate';

const RANGE_OPTIONS: ReadonlyArray<{
  readonly value: RecommendationMetricsRange;
  readonly label: string;
}> = [
  { value: '24h', label: '近 24 小时' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
];

const SCOPE_OPTIONS: ReadonlyArray<{
  readonly value: RecommendationScope;
  readonly label: string;
}> = [
  { value: 'ALL', label: '全部' },
  { value: 'MANGA', label: '漫画' },
  { value: 'NOVEL', label: '小说' },
];

const TREND_METRIC_OPTIONS: ReadonlyArray<{
  readonly value: TrendMetricKey;
  readonly label: string;
}> = [
  { value: 'ctr', label: '点击率' },
  { value: 'impressions', label: '曝光量' },
  { value: 'readRate', label: '开读率' },
];

const COUNT_FORMATTER = new Intl.NumberFormat('zh-CN');

const formatCount = (value: number): string => COUNT_FORMATTER.format(value);

const formatPercent = (value: number | null): string =>
  value === null ? '—' : `${value.toFixed(2)}%`;

const formatDelta = (value: number | null, suffix = '%'): string | null => {
  if (value === null) return null;
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}${suffix}`;
};

const getScopeLabel = (scope: RecommendationScope): string => {
  if (scope === 'MANGA') return '漫画分区';
  if (scope === 'NOVEL') return '小说分区';
  return '全部分区';
};

const getRangeLabel = (range: RecommendationMetricsRange): string => {
  if (range === '24h') return '近 24 小时';
  if (range === '30d') return '近 30 天';
  return '近 7 天';
};

const MetricHintTooltip = ({ label, content }: { label: string; content: string }) => (
  <Tooltip delay={150}>
    <Tooltip.Trigger aria-label={label}>
      <span
        className="
          inline-flex cursor-help items-center text-muted
          hover:text-foreground
        "
      >
        <Info aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
      </span>
    </Tooltip.Trigger>
    <Tooltip.Content className="max-w-64 text-xs/relaxed" placement="top">
      {content}
    </Tooltip.Content>
  </Tooltip>
);

const KpiMetricCard = ({
  title,
  value,
  deltaText,
  isPositive,
  hint,
}: {
  title: string;
  value: string;
  deltaText: string | null;
  isPositive: boolean;
  hint: string;
}) => (
  <Card className="gap-2 border border-border/80 bg-surface p-4">
    <div className="flex items-center justify-between gap-2">
      <span className="text-xs font-medium text-muted">{title}</span>
      <MetricHintTooltip content={hint} label={`${title}说明`} />
    </div>
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">
        {value}
      </span>
      {deltaText !== null ? (
        <span
          className={cn(
            'rounded-full px-2 py-0.5 text-xs font-medium tabular-nums',
            isPositive ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger',
          )}
        >
          {deltaText}
        </span>
      ) : null}
    </div>
  </Card>
);

const ChannelRow = ({ channel }: { channel: AdminRecommendationChannelMetrics }) => {
  const isHot = channel.source === 'hot';
  const shareGap =
    channel.actualShare !== null ? Math.abs(channel.configWeight - channel.actualShare) : 0;
  const isUnderDelivered = isHot && channel.actualShare !== null && shareGap >= 10;

  return (
    <tr
      className="
        transition-colors
        hover:bg-default/40
      "
    >
      <th aria-label={isHot ? '热度路' : '最新路'} className="px-5 py-3 font-normal" scope="row">
        <div className="flex items-center gap-2">
          <span
            className="size-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: isHot ? CHART_COLORS[0] : CHART_COLORS[1] }}
          />
          <span className="font-medium text-foreground">{isHot ? '热度路' : '最新路'}</span>
          <StatusBadge tone={isHot ? 'warning' : 'accent'}>{channel.source}</StatusBadge>
        </div>
      </th>
      <td className="px-4 py-3 text-right font-mono text-xs text-muted tabular-nums">
        {channel.configWeight}%
      </td>
      <td className="px-4 py-3 text-right">
        <span
          className={cn(
            'font-mono text-xs font-semibold tabular-nums',
            isUnderDelivered ? 'text-warning' : 'text-foreground',
          )}
        >
          {formatPercent(channel.actualShare)}
        </span>
      </td>
      <td className="px-4 py-3 text-right font-mono text-xs text-foreground tabular-nums">
        {formatCount(channel.impressions)}
      </td>
      <td className="px-4 py-3 text-right font-mono text-xs text-foreground tabular-nums">
        {formatCount(channel.clicks)}
      </td>
      <td
        className="
          px-4 py-3 text-right font-mono text-xs font-semibold text-foreground tabular-nums
        "
      >
        {formatPercent(channel.ctr)}
      </td>
      <td className="px-4 py-3 text-right font-mono text-xs text-foreground tabular-nums">
        {formatPercent(channel.readRate)}
      </td>
      <td className="px-5 py-3 text-right font-mono text-xs text-foreground tabular-nums">
        {formatPercent(channel.completeRate)}
      </td>
    </tr>
  );
};

const DiagnosticItem = ({ item }: { item: AdminRecommendationDiagnostic }) => (
  <div className="flex items-start gap-2 text-xs/relaxed">
    {item.tone === 'warning' ? (
      <AlertTriangle
        aria-hidden="true"
        className="mt-0.5 size-3.5 shrink-0 text-warning"
        strokeWidth={1.75}
      />
    ) : item.tone === 'success' ? (
      <CheckCircle2
        aria-hidden="true"
        className="mt-0.5 size-3.5 shrink-0 text-success"
        strokeWidth={1.75}
      />
    ) : (
      <Info
        aria-hidden="true"
        className="mt-0.5 size-3.5 shrink-0 text-accent"
        strokeWidth={1.75}
      />
    )}
    <span className="text-foreground/90">{item.message}</span>
  </div>
);

const PositionDecayCard = ({
  positions,
}: {
  positions: ReadonlyArray<AdminRecommendationPositionBucketItem>;
}) => {
  const maxCtr = Math.max(
    1,
    ...positions.flatMap((item) => [item.hotCtr ?? 0, item.latestCtr ?? 0]),
  );
  const topBucket = positions[0];
  const topShareText =
    topBucket && topBucket.clickShare !== null
      ? `${topBucket.label}贡献了 ${topBucket.clickShare.toFixed(1)}% 的点击`
      : '暂无足够顺位点击样本';

  return (
    <Card className="h-full gap-4 border border-border/80 bg-surface p-5">
      <div className="flex items-center gap-2">
        <IconBadge icon={<Layers strokeWidth={1.75} />} size="sm" tone="accent" />
        <Card.Title className="text-sm">顺位衰减分布</Card.Title>
      </div>

      <div className="flex flex-1 flex-col justify-center gap-4">
        {positions.map((item) => {
          const hotWidth = item.hotCtr !== null ? Math.min(100, (item.hotCtr / maxCtr) * 100) : 0;
          const latestWidth =
            item.latestCtr !== null ? Math.min(100, (item.latestCtr / maxCtr) * 100) : 0;

          return (
            <div key={item.bucketKey} className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-foreground">{item.label}</span>
                <span className="text-muted tabular-nums">
                  {item.clickShare !== null ? `${item.clickShare.toFixed(1)}% 点击` : '0% 点击'}
                </span>
              </div>

              <div className="space-y-1">
                <div className="flex items-center gap-2 text-xs">
                  <span className="w-10 shrink-0 text-muted">热度</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-default/70">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${hotWidth}%`, backgroundColor: CHART_COLORS[0] }}
                    />
                  </div>
                  <span className="w-14 shrink-0 text-right font-mono text-foreground tabular-nums">
                    {formatPercent(item.hotCtr)}
                  </span>
                </div>

                <div className="flex items-center gap-2 text-xs">
                  <span className="w-10 shrink-0 text-muted">最新</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-default/70">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${latestWidth}%`, backgroundColor: CHART_COLORS[1] }}
                    />
                  </div>
                  <span className="w-14 shrink-0 text-right font-mono text-foreground tabular-nums">
                    {formatPercent(item.latestCtr)}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex items-start gap-2 border-t border-separator pt-3 text-xs text-muted">
        <Info
          aria-hidden="true"
          className="mt-0.5 size-3.5 shrink-0 text-accent"
          strokeWidth={1.75}
        />
        <span>{topShareText}；同顺位区间内对比两路点击率可消除位置偏置。</span>
      </div>
    </Card>
  );
};

const MetricsGuideDrawer = ({
  isOpen,
  onOpenChange,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}) => (
  <Drawer.Backdrop isOpen={isOpen} variant="blur" onOpenChange={onOpenChange}>
    <Drawer.Content placement="right">
      <Drawer.Dialog className="w-110 max-w-[92vw] bg-surface p-0">
        <Drawer.Header
          className="
            flex shrink-0 items-center justify-between gap-3 border-b border-separator px-5 py-4
          "
        >
          <div className="flex items-center gap-2.5">
            <IconBadge icon={<BookOpen strokeWidth={1.75} />} size="sm" tone="accent" />
            <Drawer.Heading className="text-sm font-semibold">效果复盘指标口径说明</Drawer.Heading>
          </div>
          <Drawer.CloseTrigger />
        </Drawer.Header>
        <Drawer.Body className="px-5 py-4">
          <div className="flex flex-col gap-3.5 text-xs/relaxed text-muted">
            <div className="space-y-1.5 rounded-xl border border-border/70 bg-default/35 p-3.5">
              <div className="font-semibold text-foreground">
                1. 为什么「实际曝光占比」会和「配置权重」不一样？
              </div>
              <p>
                配置权重决定的是排坑比例（如热度 50% / 最新
                50%）。若热度榜作品被高活跃读者刷完或仍在短期去重期内，系统会自动由最新路原位兜底补齐，导致最新路实际曝光占比高于配置权重。
              </p>
            </div>
            <div className="space-y-1.5 rounded-xl border border-border/70 bg-default/35 p-3.5">
              <div className="font-semibold text-foreground">2. 什么是「点后开读率」？</div>
              <p>
                读者点击推荐卡片后，进一步打开任意章节阅读的转化比例（归因章节进入次数 ÷
                推荐点击次数）。配合点击率可区分「标题/封面吸引」与「内容真实留存」。
              </p>
            </div>
            <div className="space-y-1.5 rounded-xl border border-border/70 bg-default/35 p-3.5">
              <div className="font-semibold text-foreground">3. 为什么要看「顺位衰减分布」？</div>
              <p>
                第 1–6 位卡片天然比第 20
                位更容易获得点击。将顺位切分区间并在同一排位内对比热度路与最新路，可消除位置红利干扰。
              </p>
            </div>
            <div className="space-y-1.5 rounded-xl border border-border/70 bg-default/35 p-3.5">
              <div className="font-semibold text-foreground">4. 趋势图里的虚线竖标是什么？</div>
              <p>
                读取配置中心版本快照（AppConfig）在当前时间窗口内的发布节点，便于直接对照改参前后的曲线走势。
              </p>
            </div>
          </div>
        </Drawer.Body>
      </Drawer.Dialog>
    </Drawer.Content>
  </Drawer.Backdrop>
);

const MetricsSkeleton = () => (
  <div className="space-y-5">
    <div
      className="
        grid grid-cols-1 gap-3.5
        sm:grid-cols-2
        lg:grid-cols-4
      "
    >
      {[0, 1, 2, 3].map((idx) => (
        <Card key={idx} className="gap-2 border border-border/80 bg-surface p-4">
          <Skeleton className="h-3.5 w-20 rounded-md" />
          <Skeleton className="h-7 w-28 rounded-md" />
        </Card>
      ))}
    </div>
    <Card className="gap-3 border border-border/80 bg-surface p-5">
      <Skeleton className="h-4 w-40 rounded-md" />
      <Skeleton className="h-28 w-full rounded-lg" />
    </Card>
    <div
      className="
        grid grid-cols-1 gap-5
        lg:grid-cols-12
      "
    >
      <Card
        className="
          gap-3 border border-border/80 bg-surface p-5
          lg:col-span-7
        "
      >
        <Skeleton className="h-4 w-36 rounded-md" />
        <Skeleton className="h-60 w-full rounded-lg" />
      </Card>
      <Card
        className="
          gap-3 border border-border/80 bg-surface p-5
          lg:col-span-5
        "
      >
        <Skeleton className="h-4 w-32 rounded-md" />
        <Skeleton className="h-60 w-full rounded-lg" />
      </Card>
    </div>
  </div>
);

const RecommendationMetricsContent = ({
  data,
  isFetching,
}: {
  data: AdminRecommendationMetricsOutput;
  isFetching: boolean;
}) => {
  const shouldReduceMotion = useReducedMotion();
  const [trendMetric, setTrendMetric] = useState<TrendMetricKey>('ctr');
  const animateChart = shouldReduceMotion !== true;

  const trendData = data.trend.map((point) => ({
    bucket: point.bucket,
    label: point.label,
    hot:
      trendMetric === 'ctr'
        ? (point.hotCtr ?? 0)
        : trendMetric === 'impressions'
          ? point.hotImpressions
          : (point.hotReadRate ?? 0),
    latest:
      trendMetric === 'ctr'
        ? (point.latestCtr ?? 0)
        : trendMetric === 'impressions'
          ? point.latestImpressions
          : (point.latestReadRate ?? 0),
  }));

  const hasTrendActivity = data.summary.impressions > 0;
  const valueFormatter = (val: unknown): string => {
    const num = Number(val);
    if (trendMetric === 'impressions') {
      return `${formatCount(num)} 次`;
    }
    return `${num.toFixed(2)}%`;
  };

  const { summary } = data;
  const impressionsDelta = formatDelta(summary.deltas.impressionsPct, '%');
  const ctrDelta = formatDelta(summary.deltas.ctrDiff, '%');
  const readRateDelta = formatDelta(summary.deltas.readRateDiff, '%');
  const dismissDelta = formatDelta(summary.deltas.dismissRateDiff, '%');

  return (
    <div className="space-y-5">
      <section aria-label="核心健康度指标">
        <div
          className="
            grid grid-cols-1 gap-3.5
            sm:grid-cols-2
            lg:grid-cols-4
          "
        >
          <KpiMetricCard
            deltaText={impressionsDelta}
            hint="推荐卡片有效曝光次数（moelian.rec_impression）"
            isPositive={(summary.deltas.impressionsPct ?? 0) >= 0}
            title="有效曝光"
            value={formatCount(summary.impressions)}
          />
          <KpiMetricCard
            deltaText={ctrDelta}
            hint="推荐点击次数 ÷ 有效曝光次数，衡量推荐封面与标题吸引力"
            isPositive={(summary.deltas.ctrDiff ?? 0) >= 0}
            title="推荐点击率 (CTR)"
            value={formatPercent(summary.ctr)}
          />
          <KpiMetricCard
            deltaText={readRateDelta}
            hint="带推荐归因的章节进入次数 ÷ 推荐点击次数"
            isPositive={(summary.deltas.readRateDiff ?? 0) >= 0}
            title="点后开读率"
            value={formatPercent(summary.readRate)}
          />
          <KpiMetricCard
            deltaText={dismissDelta}
            hint="读者主动标记不感兴趣次数 ÷ 有效曝光次数，越低越健康"
            isPositive={(summary.deltas.dismissRateDiff ?? 0) <= 0}
            title="不感兴趣率"
            value={formatPercent(summary.dismissRate)}
          />
        </div>
      </section>

      <Card className="gap-0 overflow-hidden border border-border/80 bg-surface p-0">
        <div
          className="
            flex flex-wrap items-center justify-between gap-2 border-b border-separator px-5 py-3.5
          "
        >
          <div className="flex items-center gap-2">
            <IconBadge icon={<BarChart3 strokeWidth={1.75} />} size="sm" tone="accent" />
            <h2 className="text-sm font-semibold text-foreground">双路召回效果对比</h2>
          </div>
          <span className="text-xs text-muted tabular-nums">
            口径：{getRangeLabel(data.range)} · {getScopeLabel(data.scope)}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-170 border-collapse text-left">
            <thead>
              <tr className="border-b border-separator bg-default/35 text-xs text-muted">
                <th className="px-5 py-2.5 font-medium">召回通道</th>
                <th className="px-4 py-2.5 text-right font-medium">配置权重</th>
                <th className="px-4 py-2.5 text-right font-medium">实际曝光占比</th>
                <th className="px-4 py-2.5 text-right font-medium">有效曝光</th>
                <th className="px-4 py-2.5 text-right font-medium">点击量</th>
                <th className="px-4 py-2.5 text-right font-medium">点击率 (CTR)</th>
                <th className="px-4 py-2.5 text-right font-medium">点后开读率</th>
                <th className="px-5 py-2.5 text-right font-medium">章节完读率</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-separator text-sm">
              {data.channels.map((channel) => (
                <ChannelRow key={channel.source} channel={channel} />
              ))}
            </tbody>
          </table>
        </div>

        <div className="space-y-1.5 border-t border-separator bg-default/25 px-5 py-3">
          {data.diagnostics.map((item) => (
            <DiagnosticItem key={`${item.tone}-${item.message}`} item={item} />
          ))}
        </div>
      </Card>

      <div
        className="
          grid grid-cols-1 gap-5
          lg:grid-cols-12
        "
      >
        <div
          className="
            min-w-0
            lg:col-span-7
          "
        >
          <ChartPortalCard
            compact
            headerAction={
              <fieldset
                aria-label="趋势指标"
                className="
                  inline-flex items-center rounded-lg border border-border/80 bg-default/40 p-0.5
                "
              >
                {TREND_METRIC_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    className={cn(
                      'cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                      trendMetric === option.value
                        ? 'bg-surface text-foreground shadow-xs'
                        : `
                          text-muted
                          hover:text-foreground
                        `,
                    )}
                    type="button"
                    onClick={() => setTrendMetric(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </fieldset>
            }
            icon={<TrendingUp strokeWidth={1.75} />}
            portalTestId="recommendation-trend-tooltip-portal"
            title="趋势与调参对比"
          >
            {(portalContainer) => (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-4 px-1 text-xs text-muted">
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="size-2 rounded-full"
                      style={{ backgroundColor: CHART_COLORS[0] }}
                    />
                    热度路 (hot)
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="size-2 rounded-full"
                      style={{ backgroundColor: CHART_COLORS[1] }}
                    />
                    最新路 (latest)
                  </span>
                  {data.versionMarkers.length > 0 ? (
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-3 border-t-2 border-dashed border-warning" />
                      配置版本发布
                    </span>
                  ) : null}
                </div>

                <ChartContainer
                  empty={!hasTrendActivity}
                  emptyDescription="主站上报推荐曝光与点击事件后将自动绘制双路趋势曲线"
                  emptyTitle="暂无趋势数据"
                  height={250}
                  loading={isFetching && !hasTrendActivity}
                >
                  <LineChart data={trendData} margin={{ top: 12, right: 12, left: -6, bottom: 2 }}>
                    <CartesianGrid
                      stroke="var(--chart-grid)"
                      strokeDasharray="3 3"
                      vertical={false}
                    />
                    <XAxis
                      axisLine={false}
                      dataKey="label"
                      minTickGap={18}
                      stroke="var(--chart-axis)"
                      tick={{ fontSize: 11 }}
                      tickLine={false}
                    />
                    <YAxis
                      axisLine={false}
                      stroke="var(--chart-axis)"
                      tick={{ fontSize: 11 }}
                      tickFormatter={(val: number) =>
                        trendMetric === 'impressions' ? formatCount(val) : `${val}%`
                      }
                      tickLine={false}
                      width={46}
                    />
                    <RechartsTooltip
                      content={<ChartTooltip valueFormatter={valueFormatter} />}
                      cursor={{ stroke: 'var(--border)', strokeDasharray: '3 3', strokeWidth: 1 }}
                      portal={portalContainer}
                    />
                    {data.versionMarkers.map((marker) => {
                      const matchedPoint = data.trend.find((pt) => pt.bucket === marker.bucket);
                      if (!matchedPoint) return null;
                      return (
                        <ReferenceLine
                          key={marker.version}
                          label={{
                            value: `v${marker.version}`,
                            position: 'top',
                            fill: 'var(--warning)',
                            fontSize: 11,
                          }}
                          stroke="var(--warning)"
                          strokeDasharray="4 4"
                          x={matchedPoint.label}
                        />
                      );
                    })}
                    <Line
                      activeDot={{ r: 4 }}
                      animationDuration={MOTION_CHART_DURATION_MS}
                      dataKey="hot"
                      dot={trendData.length <= 14}
                      isAnimationActive={animateChart}
                      name="热度路"
                      stroke={CHART_COLORS[0]}
                      strokeWidth={2}
                      type="monotone"
                    />
                    <Line
                      activeDot={{ r: 4 }}
                      animationDuration={MOTION_CHART_DURATION_MS}
                      dataKey="latest"
                      dot={trendData.length <= 14}
                      isAnimationActive={animateChart}
                      name="最新路"
                      stroke={CHART_COLORS[1]}
                      strokeWidth={2}
                      type="monotone"
                    />
                  </LineChart>
                </ChartContainer>

                {data.versionMarkers.length > 0 ? (
                  <div
                    className="
                      flex flex-wrap items-center gap-2 border-t border-separator pt-2.5 text-xs
                    "
                  >
                    {data.versionMarkers.map((marker) => (
                      <span
                        key={marker.version}
                        className="
                          inline-flex items-center gap-1.5 rounded-md border border-border/70
                          bg-default/35 px-2 py-1 text-muted
                        "
                      >
                        <StatusBadge tone="warning">v{marker.version}</StatusBadge>
                        <span className="tabular-nums">{formatSiteDateTime(marker.createdAt)}</span>
                        <span className="text-foreground/85">{marker.summary}</span>
                      </span>
                    ))}
                  </div>
                ) : null}
              </div>
            )}
          </ChartPortalCard>
        </div>

        <div
          className="
            min-w-0
            lg:col-span-5
          "
        >
          <PositionDecayCard positions={data.positions} />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
        <span>
          数据来源：RecommendationHourlyMetric 小时预聚合表（每小时第 15 分自动滚算）与
          RecommendationExclusion
        </span>
        <span className="tabular-nums">
          统计时间：{formatSiteDateTime(data.generatedAt)} · 时区 {SITE_TIME_ZONE}
        </span>
      </div>
    </div>
  );
};

export const RecommendationMetricsTab = ({
  range,
  scope,
  onRangeChange,
  onScopeChange,
}: RecommendationMetricsTabProps) => {
  const [guideOpen, setGuideOpen] = useState(false);

  const metricsQuery = useQuery({
    ...buildRecommendationMetricsQueryOptions(range, scope),
    placeholderData: keepPreviousData,
  });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <fieldset
            aria-label="时间范围"
            className="inline-flex items-center rounded-lg border border-border/80 bg-surface p-0.5"
          >
            {RANGE_OPTIONS.map((option) => (
              <button
                key={option.value}
                className={cn(
                  'cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  range === option.value
                    ? 'bg-default text-foreground'
                    : `
                      text-muted
                      hover:text-foreground
                    `,
                )}
                type="button"
                onClick={() => onRangeChange(option.value)}
              >
                {option.label}
              </button>
            ))}
          </fieldset>

          <fieldset
            aria-label="内容分区"
            className="inline-flex items-center rounded-lg border border-border/80 bg-surface p-0.5"
          >
            {SCOPE_OPTIONS.map((option) => (
              <button
                key={option.value}
                className={cn(
                  'cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  scope === option.value
                    ? 'bg-default text-foreground'
                    : `
                      text-muted
                      hover:text-foreground
                    `,
                )}
                type="button"
                onClick={() => onScopeChange(option.value)}
              >
                {option.label}
              </button>
            ))}
          </fieldset>
        </div>

        <Button size="sm" type="button" variant="ghost" onPress={() => setGuideOpen(true)}>
          <BookOpen aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          <span>指标口径说明</span>
        </Button>
      </div>

      {metricsQuery.data !== undefined ? (
        <RecommendationMetricsContent
          data={metricsQuery.data}
          isFetching={metricsQuery.isFetching}
        />
      ) : metricsQuery.isError ? (
        <Card className="border border-border/80 bg-surface">
          <ErrorState error={metricsQuery.error} onRetry={() => void metricsQuery.refetch()} />
        </Card>
      ) : (
        <MetricsSkeleton />
      )}

      <MetricsGuideDrawer isOpen={guideOpen} onOpenChange={setGuideOpen} />
    </div>
  );
};
