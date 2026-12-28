import { Button, Card, Modal, Skeleton } from '@heroui/react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  CheckCircle2,
  Eye,
  Info,
  Layers,
  Minus,
  MousePointerClick,
  ThumbsDown,
  TrendingDown,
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
import { createDataTableColumnHelper, DataTable } from '@/components/DataTable';
import type { DataTableColumnDef } from '@/components/DataTable';
import { ErrorState } from '@/components/ErrorState';
import { IconBadge } from '@/components/IconBadge';
import { StatCard, StatCardSkeleton } from '@/components/StatCard';
import { StatusBadge } from '@/components/StatusBadge';
import { formatMetricCount } from '@/features/analytics/format';
import { formatChartAxisCount } from '@/lib/format';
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

interface SegmentedOption<TValue extends string> {
  readonly value: TValue;
  readonly label: string;
}

const RANGE_OPTIONS: ReadonlyArray<SegmentedOption<RecommendationMetricsRange>> = [
  { value: '24h', label: '近 24 小时' },
  { value: '7d', label: '近 7 天' },
  { value: '30d', label: '近 30 天' },
];

const SCOPE_OPTIONS: ReadonlyArray<SegmentedOption<RecommendationScope>> = [
  { value: 'ALL', label: '全部' },
  { value: 'MANGA', label: '漫画' },
  { value: 'NOVEL', label: '小说' },
];

const TREND_METRIC_OPTIONS: ReadonlyArray<SegmentedOption<TrendMetricKey>> = [
  { value: 'ctr', label: '点击率' },
  { value: 'impressions', label: '曝光量' },
  { value: 'readRate', label: '开读率' },
];

const KPI_SKELETON_KEYS = ['impressions', 'ctr', 'readRate', 'dismissRate'] as const;

const formatPercent = (value: number | null): string =>
  value === null ? '—' : `${value.toFixed(2)}%`;

const formatDelta = (value: number | null, suffix = '%'): string | null => {
  if (value === null) {
    return null;
  }
  const sign = value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}${suffix}`;
};

const resolveTrendDirection = (value: number | null): 'up' | 'down' | 'flat' => {
  if (value === null || value === 0) {
    return 'flat';
  }
  return value > 0 ? 'up' : 'down';
};

const getScopeLabel = (scope: RecommendationScope): string => {
  if (scope === 'MANGA') {
    return '漫画分区';
  }
  if (scope === 'NOVEL') {
    return '小说分区';
  }
  return '全部分区';
};

const getRangeLabel = (range: RecommendationMetricsRange): string => {
  if (range === '24h') {
    return '近 24 小时';
  }
  if (range === '30d') {
    return '近 30 天';
  }
  return '近 7 天';
};

interface MetricsSegmentedControlProps<TValue extends string> {
  ariaLabel: string;
  options: ReadonlyArray<SegmentedOption<TValue>>;
  value: TValue;
  onChange: (nextValue: TValue) => void;
}

const MetricsSegmentedControl = <TValue extends string>({
  ariaLabel,
  options,
  value,
  onChange,
}: MetricsSegmentedControlProps<TValue>) => (
  <fieldset
    aria-label={ariaLabel}
    className="
      m-0 inline-flex h-8 items-center rounded-xl border border-border/75 bg-surface-secondary p-0.5
    "
  >
    {options.map((option) => {
      const active = value === option.value;
      return (
        <button
          key={option.value}
          aria-pressed={active}
          className={cn(
            `
              inline-flex h-full items-center rounded-lg px-2.5 text-xs font-medium
              whitespace-nowrap transition-colors
              focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
            `,
            active
              ? 'bg-surface text-foreground shadow-xs'
              : `
                text-muted
                hover:text-foreground
              `,
          )}
          type="button"
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      );
    })}
  </fieldset>
);

const DismissDeltaBadge = ({ value }: { value: number | null }) => {
  const deltaText = formatDelta(value, '%');
  if (deltaText === null || value === null) {
    return <span>暂无上期对比</span>;
  }
  const isImproved = value < 0;
  const isFlat = value === 0;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-medium tabular-nums',
        isFlat
          ? 'bg-surface-secondary text-muted'
          : isImproved
            ? 'bg-success-soft text-success-soft-foreground'
            : 'bg-danger-soft text-danger-soft-foreground',
      )}
    >
      {isFlat ? (
        <Minus aria-hidden="true" className="size-3" />
      ) : isImproved ? (
        <TrendingDown aria-hidden="true" className="size-3" />
      ) : (
        <TrendingUp aria-hidden="true" className="size-3" />
      )}
      <span>{deltaText}</span>
    </span>
  );
};

const channelColumnHelper = createDataTableColumnHelper<AdminRecommendationChannelMetrics>();

const CHANNEL_COLUMNS: Array<DataTableColumnDef<AdminRecommendationChannelMetrics>> =
  channelColumnHelper.columns([
    channelColumnHelper.display({
      id: 'source',
      header: '召回通道',
      meta: { skeleton: 'badge' },
      cell: ({ row }) => {
        const channel = row.original;
        const isHot = channel.source === 'hot';
        return (
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="size-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: isHot ? CHART_COLORS[0] : CHART_COLORS[1] }}
            />
            <span className="font-medium text-foreground">{isHot ? '热度路' : '最新路'}</span>
            <StatusBadge tone={isHot ? 'warning' : 'accent'}>{channel.source}</StatusBadge>
          </div>
        );
      },
    }),
    channelColumnHelper.accessor('configWeight', {
      header: '配置权重',
      meta: { align: 'right', width: '96px', skeleton: 'number' },
      cell: (info) => <span className="text-muted tabular-nums">{info.getValue()}%</span>,
    }),
    channelColumnHelper.accessor('actualShare', {
      header: '实际曝光占比',
      meta: { align: 'right', width: '116px', skeleton: 'number' },
      cell: ({ row }) => {
        const channel = row.original;
        const shareGap =
          channel.actualShare !== null ? Math.abs(channel.configWeight - channel.actualShare) : 0;
        const isUnderDelivered =
          channel.source === 'hot' && channel.actualShare !== null && shareGap >= 10;
        return (
          <span
            className={cn(
              'font-semibold tabular-nums',
              isUnderDelivered ? 'text-warning' : 'text-foreground',
            )}
          >
            {formatPercent(channel.actualShare)}
          </span>
        );
      },
    }),
    channelColumnHelper.accessor('impressions', {
      header: '有效曝光',
      meta: { align: 'right', width: '104px', skeleton: 'number' },
      cell: (info) => (
        <span className="text-foreground tabular-nums">{formatMetricCount(info.getValue())}</span>
      ),
    }),
    channelColumnHelper.accessor('clicks', {
      header: '点击量',
      meta: { align: 'right', width: '96px', skeleton: 'number' },
      cell: (info) => (
        <span className="text-foreground tabular-nums">{formatMetricCount(info.getValue())}</span>
      ),
    }),
    channelColumnHelper.accessor('ctr', {
      header: '点击率 (CTR)',
      meta: { align: 'right', width: '112px', skeleton: 'number' },
      cell: (info) => (
        <span className="font-semibold text-foreground tabular-nums">
          {formatPercent(info.getValue())}
        </span>
      ),
    }),
    channelColumnHelper.accessor('readRate', {
      header: '点后开读率',
      meta: { align: 'right', width: '108px', skeleton: 'number' },
      cell: (info) => (
        <span className="text-foreground tabular-nums">{formatPercent(info.getValue())}</span>
      ),
    }),
    channelColumnHelper.accessor('completeRate', {
      header: '章节完读率',
      meta: { align: 'right', width: '108px', skeleton: 'number' },
      cell: (info) => (
        <span className="text-foreground tabular-nums">{formatPercent(info.getValue())}</span>
      ),
    }),
  ]);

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
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-tertiary">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${hotWidth}%`, backgroundColor: CHART_COLORS[0] }}
                    />
                  </div>
                  <span className="w-14 shrink-0 text-right font-medium text-foreground tabular-nums">
                    {formatPercent(item.hotCtr)}
                  </span>
                </div>

                <div className="flex items-center gap-2 text-xs">
                  <span className="w-10 shrink-0 text-muted">最新</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-tertiary">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${latestWidth}%`, backgroundColor: CHART_COLORS[1] }}
                    />
                  </div>
                  <span className="w-14 shrink-0 text-right font-medium text-foreground tabular-nums">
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

const MetricsGuideDialog = ({
  isOpen,
  onOpenChange,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}) => (
  <Modal.Backdrop isDismissable isOpen={isOpen} variant="blur" onOpenChange={onOpenChange}>
    <Modal.Container placement="center" size="lg">
      <Modal.Dialog
        className="
          flex max-h-[82dvh] flex-col
          sm:max-w-150
        "
        data-testid="recommendation-metrics-guide-dialog"
      >
        <Modal.CloseTrigger />
        <Modal.Header className="flex flex-row items-center gap-3 border-b border-separator/80 pr-8 pb-3.5">
          <Modal.Icon className="bg-accent-soft text-accent-soft-foreground">
            <BookOpen aria-hidden="true" className="size-4" strokeWidth={1.75} />
          </Modal.Icon>
          <div className="min-w-0 flex-1">
            <Modal.Heading>效果复盘指标口径说明</Modal.Heading>
            <p className="mt-0.5 text-xs text-muted">
              双路曝光占比、转化率及顺位衰减的计算口径与常见解读
            </p>
          </div>
        </Modal.Header>

        <Modal.Body className="mt-0! studio-scrollbar-auto py-4">
          <div className="flex flex-col gap-3 text-xs/relaxed text-muted">
            <div
              className="
                space-y-1.5 rounded-xl border border-border/70 bg-surface-secondary/55 p-3.5
              "
            >
              <div className="font-semibold text-foreground">
                1. 为什么「实际曝光占比」会和「配置权重」不一样？
              </div>
              <p>
                配置权重决定的是排坑比例（如热度 50% / 最新
                50%）。若热度榜作品被高活跃读者刷完或仍在短期去重期内，系统会自动由最新路原位兜底补齐，导致最新路实际曝光占比高于配置权重。
              </p>
            </div>
            <div
              className="
                space-y-1.5 rounded-xl border border-border/70 bg-surface-secondary/55 p-3.5
              "
            >
              <div className="font-semibold text-foreground">2. 什么是「点后开读率」？</div>
              <p>
                读者点击推荐卡片后，进一步打开任意章节阅读的转化比例（归因章节进入次数 ÷
                推荐点击次数）。配合点击率可区分「标题/封面吸引」与「内容真实留存」。
              </p>
            </div>
            <div
              className="
                space-y-1.5 rounded-xl border border-border/70 bg-surface-secondary/55 p-3.5
              "
            >
              <div className="font-semibold text-foreground">3. 为什么要看「顺位衰减分布」？</div>
              <p>
                第 1–6 位卡片天然比第 20
                位更容易获得点击。将顺位切分区间并在同一排位内对比热度路与最新路，可消除位置红利干扰。
              </p>
            </div>
            <div
              className="
                space-y-1.5 rounded-xl border border-border/70 bg-surface-secondary/55 p-3.5
              "
            >
              <div className="font-semibold text-foreground">4. 趋势图里的虚线竖标是什么？</div>
              <p>
                读取配置中心版本快照（AppConfig）在当前时间窗口内的发布节点，便于直接对照改参前后的曲线走势。
              </p>
            </div>
          </div>
        </Modal.Body>

        <Modal.Footer className="mt-0! border-t border-separator/80 pt-3.5">
          <Button size="sm" type="button" variant="secondary" onPress={() => onOpenChange(false)}>
            关闭
          </Button>
        </Modal.Footer>
      </Modal.Dialog>
    </Modal.Container>
  </Modal.Backdrop>
);

const MetricsSkeleton = () => (
  <div className="studio-skeleton-group space-y-5">
    <div
      className="
        grid grid-cols-1 gap-3.5
        sm:grid-cols-2
        lg:grid-cols-4
      "
    >
      {KPI_SKELETON_KEYS.map((key) => (
        <StatCardSkeleton key={key} />
      ))}
    </div>
    <Card className="gap-3 border border-border/80 bg-surface p-5">
      <Skeleton className="h-4 w-40 rounded-md" />
      <Skeleton className="h-28 w-full rounded-xl" />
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
        <Skeleton className="h-60 w-full rounded-xl" />
      </Card>
      <Card
        className="
          gap-3 border border-border/80 bg-surface p-5
          lg:col-span-5
        "
      >
        <Skeleton className="h-4 w-32 rounded-md" />
        <Skeleton className="h-60 w-full rounded-xl" />
      </Card>
    </div>
  </div>
);

const RecommendationMetricsContent = ({
  data,
  isFetching,
  isPlaceholderData,
}: {
  data: AdminRecommendationMetricsOutput;
  isFetching: boolean;
  isPlaceholderData: boolean;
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
  const valueFormatter = (val: number | string): string => {
    const num = Number(val);
    if (trendMetric === 'impressions') {
      return `${formatMetricCount(num)} 次`;
    }
    return `${num.toFixed(2)}%`;
  };

  const { summary } = data;
  const impressionsDelta = formatDelta(summary.deltas.impressionsPct, '%');
  const ctrDelta = formatDelta(summary.deltas.ctrDiff, '%');
  const readRateDelta = formatDelta(summary.deltas.readRateDiff, '%');

  return (
    <div
      className={cn(
        'studio-content-reveal space-y-5 transition-opacity duration-state',
        isPlaceholderData ? 'opacity-65' : 'opacity-100',
      )}
    >
      <section aria-label="核心健康度指标">
        <div
          className="
            grid grid-cols-1 gap-3.5
            sm:grid-cols-2
            lg:grid-cols-4
          "
        >
          <StatCard
            footnote={impressionsDelta === null ? <span>暂无上期对比</span> : undefined}
            hint="推荐卡片有效曝光次数（moelian.rec_impression）"
            icon={<Eye strokeWidth={1.75} />}
            label="有效曝光"
            tone="accent"
            trend={
              impressionsDelta !== null
                ? {
                    label: impressionsDelta,
                    direction: resolveTrendDirection(summary.deltas.impressionsPct),
                  }
                : undefined
            }
            value={formatMetricCount(summary.impressions)}
          />
          <StatCard
            footnote={ctrDelta === null ? <span>暂无上期对比</span> : undefined}
            hint="推荐点击次数 ÷ 有效曝光次数，衡量推荐封面与标题吸引力"
            icon={<MousePointerClick strokeWidth={1.75} />}
            label="推荐点击率 (CTR)"
            tone="accent"
            trend={
              ctrDelta !== null
                ? {
                    label: ctrDelta,
                    direction: resolveTrendDirection(summary.deltas.ctrDiff),
                  }
                : undefined
            }
            value={formatPercent(summary.ctr)}
          />
          <StatCard
            footnote={readRateDelta === null ? <span>暂无上期对比</span> : undefined}
            hint="带推荐归因的章节进入次数 ÷ 推荐点击次数"
            icon={<BookOpen strokeWidth={1.75} />}
            label="点后开读率"
            tone="success"
            trend={
              readRateDelta !== null
                ? {
                    label: readRateDelta,
                    direction: resolveTrendDirection(summary.deltas.readRateDiff),
                  }
                : undefined
            }
            value={formatPercent(summary.readRate)}
          />
          <StatCard
            footnote={<DismissDeltaBadge value={summary.deltas.dismissRateDiff} />}
            hint="读者主动标记不感兴趣次数 ÷ 有效曝光次数，越低越健康"
            icon={<ThumbsDown strokeWidth={1.75} />}
            label="不感兴趣率"
            tone="warning"
            value={formatPercent(summary.dismissRate)}
          />
        </div>
      </section>

      <Card className="gap-0 overflow-hidden border border-border/80 bg-surface p-0">
        <Card.Header className="flex flex-row flex-wrap items-center justify-between gap-2 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <IconBadge icon={<BarChart3 strokeWidth={1.75} />} size="sm" tone="accent" />
            <Card.Title>双路召回效果对比</Card.Title>
          </div>
          <span className="text-xs text-muted tabular-nums">
            口径：{getRangeLabel(data.range)} · {getScopeLabel(data.scope)}
          </span>
        </Card.Header>

        <DataTable
          ariaLabel="双路召回效果对比"
          className="rounded-none border-0 border-t border-separator/80"
          columns={CHANNEL_COLUMNS}
          data={data.channels}
          density="compact"
          getRowId={(channel) => channel.source}
          tableClassName="min-w-195"
        />

        {data.diagnostics.length > 0 ? (
          <div className="space-y-1.5 border-t border-separator/80 bg-surface-secondary/35 px-5 py-3">
            {data.diagnostics.map((item) => (
              <DiagnosticItem key={`${item.tone}-${item.message}`} item={item} />
            ))}
          </div>
        ) : null}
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
              <MetricsSegmentedControl
                ariaLabel="趋势指标"
                options={TREND_METRIC_OPTIONS}
                value={trendMetric}
                onChange={setTrendMetric}
              />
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
                  <LineChart data={trendData} margin={{ top: 12, right: 12, left: 0, bottom: 2 }}>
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
                        trendMetric === 'impressions' ? formatChartAxisCount(val) : `${val}%`
                      }
                      tickLine={false}
                      width={48}
                    />
                    <RechartsTooltip
                      content={<ChartTooltip valueFormatter={valueFormatter} />}
                      cursor={{ stroke: 'var(--border)', strokeDasharray: '3 3', strokeWidth: 1 }}
                      portal={portalContainer}
                    />
                    {data.versionMarkers.map((marker) => {
                      const matchedPoint = data.trend.find((pt) => pt.bucket === marker.bucket);
                      if (!matchedPoint) {
                        return null;
                      }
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
                          inline-flex items-center gap-1.5 rounded-lg border border-border/70
                          bg-surface-secondary/55 px-2 py-1 text-muted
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
          <MetricsSegmentedControl
            ariaLabel="时间范围"
            options={RANGE_OPTIONS}
            value={range}
            onChange={onRangeChange}
          />
          <MetricsSegmentedControl
            ariaLabel="内容分区"
            options={SCOPE_OPTIONS}
            value={scope}
            onChange={onScopeChange}
          />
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
          isPlaceholderData={metricsQuery.isPlaceholderData}
        />
      ) : metricsQuery.isError ? (
        <Card className="border border-border/80 bg-surface">
          <ErrorState error={metricsQuery.error} onRetry={() => void metricsQuery.refetch()} />
        </Card>
      ) : (
        <MetricsSkeleton />
      )}

      <MetricsGuideDialog isOpen={guideOpen} onOpenChange={setGuideOpen} />
    </div>
  );
};
