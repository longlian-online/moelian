import { Card } from '@heroui/react';
import { Link } from '@tanstack/react-router';
import { AlertCircle, ArrowRight, BookOpen, CircleCheck, Clock, Eye, RotateCw } from 'lucide-react';

import { CHART_COLORS } from '@/components/ChartContainer';
import { ErrorState } from '@/components/ErrorState';
import { MotionSize } from '@/components/motion/MotionSize';
import { StatCard, StatCardSkeleton } from '@/components/StatCard';
import { StatusBadge } from '@/components/StatusBadge';
import {
  clampCompletionRatePercent,
  formatCompletionRate,
  formatMetricCount,
  formatShortSiteDate,
  formatStayDuration,
} from '@/features/analytics/format';
import { DEFAULT_STAGING_SEARCH } from '@/features/staging/search';
import { DEFAULT_WORKS_SEARCH } from '@/features/works/work-search-params';
import { cn } from '@/lib/tv';
import type {
  AnalyticsDay,
  AnalyticsOverviewOutput,
  AnalyticsPulseOutput,
} from '@moelian/contracts/admin';

export interface OverviewMetricBandProps {
  readonly overview?: AnalyticsOverviewOutput['overview'];
  readonly trend?: ReadonlyArray<AnalyticsDay>;
  readonly classificationCount: number;
  readonly readyStagingCount?: number;
  readonly pulse?: AnalyticsPulseOutput;
  readonly pulseError?: unknown;
  readonly pulseLoading?: boolean;
  readonly onRetryPulse?: () => void;
  readonly loading: boolean;
  readonly isPlaceholderData?: boolean;
  readonly error?: unknown;
  readonly onRetry?: () => void;
}

const METRIC_SKELETON_KEYS = ['detail', 'chapter', 'completion', 'stay'] as const;

const summarizeDailyPeak = (
  trend: ReadonlyArray<AnalyticsDay>,
  pick: (day: AnalyticsDay) => number,
): { readonly avg: number; readonly peakDate: string | null } => {
  if (trend.length === 0) {
    return { avg: 0, peakDate: null };
  }
  let sum = 0;
  let peakVal = 0;
  let peakDate: string | null = null;
  for (const day of trend) {
    const val = pick(day);
    sum += val;
    if (val > peakVal) {
      peakVal = val;
      peakDate = day.date;
    }
  }
  return {
    avg: Math.round(sum / trend.length),
    peakDate,
  };
};

const EMPTY_TREND: ReadonlyArray<AnalyticsDay> = [];

export const OverviewMetricBand = ({
  overview,
  trend = EMPTY_TREND,
  classificationCount,
  readyStagingCount = 0,
  pulse,
  pulseError,
  pulseLoading = false,
  onRetryPulse,
  loading,
  isPlaceholderData = false,
  error,
  onRetry,
}: OverviewMetricBandProps) => {
  const readyDraftChapterCount = pulse?.readyDraftChapterCount ?? 0;
  const worksWithReadyDraftCount = pulse?.worksWithReadyDraftCount ?? 0;
  const hasPulseError = pulseError !== undefined && pulseError !== null && pulse === undefined;
  const hasTodoCapsules =
    readyStagingCount > 0 || readyDraftChapterCount > 0 || classificationCount > 0 || hasPulseError;
  const showTodoCapsules = !loading && !pulseLoading && hasTodoCapsules;
  const hasErrorWithoutData =
    !loading && error !== undefined && error !== null && overview === undefined;

  const detailSeries = trend.map((day) => day.detailViews);
  const chapterSeries = trend.map((day) => day.chapterViews);
  const detailSummary = summarizeDailyPeak(trend, (day) => day.detailViews);
  const chapterSummary = summarizeDailyPeak(trend, (day) => day.chapterViews);
  const chaptersPerDetail =
    overview !== undefined && overview.detailViews > 0
      ? (overview.chapterViews / overview.detailViews).toFixed(1)
      : null;

  return (
    <section aria-label="核心阅读指标" className="flex flex-col">
      {hasErrorWithoutData ? (
        <Card className="border border-border/80 bg-surface">
          <ErrorState compact error={error} onRetry={onRetry} />
        </Card>
      ) : loading && overview === undefined ? (
        <div
          className="
            grid grid-cols-1 gap-3.5
            @xl:grid-cols-2
            @5xl:grid-cols-4
          "
          data-testid="overview-metrics-loading"
        >
          {METRIC_SKELETON_KEYS.map((key, index) => (
            <StatCardSkeleton key={key} withSparkline={index < 2} />
          ))}
        </div>
      ) : overview !== undefined ? (
        <div
          className={cn(
            `
              grid grid-cols-1 gap-3.5 transition-opacity duration-state
              @xl:grid-cols-2
              @5xl:grid-cols-4
            `,
            isPlaceholderData ? 'opacity-65' : 'opacity-100',
          )}
        >
          <StatCard
            footnote={
              <span className="truncate">
                日均 {formatMetricCount(detailSummary.avg)} 次
                {detailSummary.peakDate !== null
                  ? ` · 峰值 ${formatShortSiteDate(detailSummary.peakDate)}`
                  : ''}
              </span>
            }
            icon={<Eye strokeWidth={1.75} />}
            label="作品详情访问"
            sparkline={
              detailSeries.length >= 2 ? { data: detailSeries, stroke: CHART_COLORS[0] } : undefined
            }
            tone="accent"
            value={formatMetricCount(overview.detailViews)}
          />

          <StatCard
            footnote={
              <span className="truncate">
                日均 {formatMetricCount(chapterSummary.avg)} 次
                {chaptersPerDetail !== null ? ` · 读章比 ${chaptersPerDetail}×` : ''}
              </span>
            }
            icon={<BookOpen strokeWidth={1.75} />}
            label="章节阅读"
            sparkline={
              chapterSeries.length >= 2
                ? { data: chapterSeries, stroke: CHART_COLORS[1] }
                : undefined
            }
            tone="accent"
            value={formatMetricCount(overview.chapterViews)}
          />

          <StatCard
            footnote={
              overview.completionRate === null ? <span>当前暂无完读率样本</span> : undefined
            }
            icon={<CircleCheck strokeWidth={1.75} />}
            label="章节读完"
            progress={
              overview.completionRate !== null
                ? {
                    label: `阅读完成率 ${formatCompletionRate(overview.completionRate)}`,
                    percent: clampCompletionRatePercent(overview.completionRate),
                  }
                : undefined
            }
            tone="success"
            value={formatMetricCount(overview.completions)}
          />

          <StatCard
            footnote={
              <>
                <StatusBadge tone="neutral">全站口径</StatusBadge>
                {overview.shareClicks > 0 || overview.quoteClicks > 0 ? (
                  <span className="truncate">
                    分享 {formatMetricCount(overview.shareClicks)} · 选段{' '}
                    {formatMetricCount(overview.quoteClicks)}
                  </span>
                ) : null}
              </>
            }
            hint="按主站有效活跃时长口径统计，属全站时间窗维度，不受作品类型与篇幅筛选影响。"
            icon={<Clock strokeWidth={1.75} />}
            label="平均活跃停留时长"
            tone="neutral"
            value={formatStayDuration(overview.averageStayMs)}
          />
        </div>
      ) : null}

      <MotionSize axis="height">
        {showTodoCapsules ? (
          <div
            aria-label="站务待办"
            className="flex flex-wrap items-center gap-2 pt-3"
            data-testid="overview-todo-strip"
          >
            {readyStagingCount > 0 ? (
              <Link
                className="
                  inline-flex studio-press items-center gap-2 rounded-full border border-accent/35
                  bg-accent-soft/75 px-3 py-1 text-xs font-medium text-foreground transition-colors
                  hover:bg-accent-soft
                "
                data-testid="overview-staging-todo-link"
                search={DEFAULT_STAGING_SEARCH}
                to="/staging"
              >
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-accent" />
                <span className="tabular-nums">当前有 {readyStagingCount} 话待整理暂存稿</span>
                <ArrowRight aria-hidden="true" className="size-3.5 text-muted" strokeWidth={1.75} />
              </Link>
            ) : null}

            {readyDraftChapterCount > 0 ? (
              <Link
                className="
                  inline-flex studio-press items-center gap-2 rounded-full border border-warning/35
                  bg-warning-soft/55 px-3 py-1 text-xs font-medium text-foreground transition-colors
                  hover:bg-warning-soft
                "
                search={{ ...DEFAULT_WORKS_SEARCH, hasReadyDraft: true }}
                to="/works"
              >
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-warning" />
                <span className="tabular-nums">
                  当前有 {readyDraftChapterCount} 话已就绪待发布草稿（{worksWithReadyDraftCount}{' '}
                  部作品）
                </span>
                <ArrowRight aria-hidden="true" className="size-3.5 text-muted" strokeWidth={1.75} />
              </Link>
            ) : null}

            {hasPulseError ? (
              <button
                className="
                  inline-flex studio-press items-center gap-1.5 rounded-full border border-danger/30
                  bg-danger-soft/50 px-3 py-1 text-xs font-medium text-danger-soft-foreground
                  transition-colors
                  hover:bg-danger-soft
                  focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
                "
                type="button"
                onClick={onRetryPulse}
              >
                <AlertCircle aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
                <span>待发草稿计数加载失败</span>
                <RotateCw aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              </button>
            ) : null}

            {classificationCount > 0 ? (
              <Link
                className="
                  inline-flex studio-press items-center gap-2 rounded-full border border-accent/25
                  bg-accent-soft/60 px-3 py-1 text-xs font-medium text-foreground transition-colors
                  hover:bg-accent-soft
                "
                search={{ ...DEFAULT_WORKS_SEARCH, hasClassification: true }}
                to="/works"
              >
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-accent" />
                <span className="tabular-nums">近期新增 {classificationCount} 条读者分类票</span>
                <ArrowRight aria-hidden="true" className="size-3.5 text-muted" strokeWidth={1.75} />
              </Link>
            ) : null}
          </div>
        ) : null}
      </MotionSize>
    </section>
  );
};
