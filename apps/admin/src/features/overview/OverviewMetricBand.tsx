import { Card } from '@heroui/react';
import { BookOpen, CircleCheck, Eye } from 'lucide-react';

import { CHART_COLORS } from '@/components/chart/chart-colors';
import { ErrorState } from '@/components/ErrorState';
import { StatCard, StatCardSkeleton } from '@/components/StatCard';
import {
  clampCompletionRatePercent,
  formatCompletionRate,
  formatMetricCount,
  formatShortSiteDate,
} from '@/features/analytics/format';
import { cn } from '@/lib/tv';
import type { AnalyticsOverviewOutput, AnalyticsWorkDay } from '@moelian/contracts/admin';

export interface OverviewMetricBandProps {
  overview?: AnalyticsOverviewOutput['overview'];
  trend?: Array<AnalyticsWorkDay>;
  loading: boolean;
  isPlaceholderData?: boolean;
  error?: unknown;
  onRetry?: () => void;
}

const METRIC_SKELETON_KEYS = ['detail', 'chapter', 'completion'] as const;

const summarizeDailyPeak = (
  trend: Array<AnalyticsWorkDay>,
  pick: (day: AnalyticsWorkDay) => number,
): { avg: number; peakDate: string | null } => {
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

const EMPTY_TREND: Array<AnalyticsWorkDay> = [];

export const OverviewMetricBand = ({
  overview,
  trend = EMPTY_TREND,
  loading,
  isPlaceholderData = false,
  error,
  onRetry,
}: OverviewMetricBandProps) => {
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
            @xl:grid-cols-3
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
              @xl:grid-cols-3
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
        </div>
      ) : null}
    </section>
  );
};
