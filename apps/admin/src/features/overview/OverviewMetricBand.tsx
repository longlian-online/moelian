import { Card, Skeleton } from '@heroui/react';
import { Link } from '@tanstack/react-router';
import { AlertCircle, ArrowRight, BookOpen, CircleCheck, Clock, Eye, RotateCw } from 'lucide-react';

import { ErrorState } from '@/components/ErrorState';
import { StatCard } from '@/components/StatCard';
import { StatusBadge } from '@/components/StatusBadge';
import {
  clampCompletionRatePercent,
  formatCompletionRate,
  formatMetricCount,
  formatStayDuration,
} from '@/features/analytics/format';
import { DEFAULT_WORKS_SEARCH } from '@/features/works/work-search-params';
import type { AnalyticsOverviewOutput, AnalyticsPulseOutput } from '@moelian/contracts/admin';

export interface OverviewMetricBandProps {
  readonly overview?: AnalyticsOverviewOutput['overview'];
  readonly classificationCount: number;
  readonly pulse?: AnalyticsPulseOutput;
  readonly pulseError?: unknown;
  readonly onRetryPulse?: () => void;
  readonly loading: boolean;
  readonly error?: unknown;
  readonly onRetry?: () => void;
}

const METRIC_SKELETON_KEYS = ['detail', 'chapter', 'completion', 'stay'] as const;

export const OverviewMetricBand = ({
  overview,
  classificationCount,
  pulse,
  pulseError,
  onRetryPulse,
  loading,
  error,
  onRetry,
}: OverviewMetricBandProps) => {
  const readyDraftChapterCount = pulse?.readyDraftChapterCount ?? 0;
  const worksWithReadyDraftCount = pulse?.worksWithReadyDraftCount ?? 0;
  const hasPulseError = pulseError !== undefined && pulseError !== null && pulse === undefined;
  const hasTodoCapsules = readyDraftChapterCount > 0 || classificationCount > 0 || hasPulseError;
  const hasErrorWithoutData =
    !loading && error !== undefined && error !== null && overview === undefined;

  return (
    <section aria-label="核心阅读指标" className="flex flex-col gap-3">
      {hasErrorWithoutData ? (
        <Card className="border border-border/80 bg-surface">
          <ErrorState compact error={error} onRetry={onRetry} />
        </Card>
      ) : loading && overview === undefined ? (
        <div
          className="
            grid grid-cols-1 gap-4
            sm:grid-cols-2
            xl:grid-cols-4
          "
          data-testid="overview-metrics-loading"
        >
          {METRIC_SKELETON_KEYS.map((key) => (
            <Skeleton key={key} className="h-31.5 w-full rounded-2xl" />
          ))}
        </div>
      ) : overview !== undefined ? (
        <div
          className="
            grid grid-cols-1 gap-4
            sm:grid-cols-2
            xl:grid-cols-4
          "
        >
          <StatCard
            icon={<Eye strokeWidth={1.75} />}
            label="作品详情访问"
            tone="accent"
            value={formatMetricCount(overview.detailViews)}
          />
          <StatCard
            icon={<BookOpen strokeWidth={1.75} />}
            label="章节阅读"
            tone="accent"
            value={formatMetricCount(overview.chapterViews)}
          />
          <StatCard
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
            footnote={<StatusBadge tone="neutral">全站口径</StatusBadge>}
            hint="按主站有效活跃时长口径统计，属全站时间窗维度，不受作品类型与篇幅筛选影响。"
            icon={<Clock strokeWidth={1.75} />}
            label="平均活跃停留时长"
            tone="neutral"
            value={formatStayDuration(overview.averageStayMs)}
          />
        </div>
      ) : null}

      {hasTodoCapsules ? (
        <div
          aria-label="站务待办"
          className="flex flex-wrap items-center gap-2.5"
          data-testid="overview-todo-strip"
        >
          {readyDraftChapterCount > 0 ? (
            <Link
              className="
                inline-flex studio-press items-center gap-2 rounded-full border border-warning/35
                bg-warning-soft/55 px-3.5 py-1.5 text-xs font-medium text-foreground
                transition-colors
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
                bg-danger-soft/50 px-3.5 py-1.5 text-xs font-medium text-danger-soft-foreground
                transition-colors
                hover:bg-danger-soft
                focus-visible:ring-2 focus-visible:ring-focus focus-visible:outline-none
              "
              type="button"
              onClick={onRetryPulse}
            >
              <AlertCircle aria-hidden="true" className="size-3.5 shrink-0" strokeWidth={1.75} />
              <span>待发草稿计数加载失败</span>
              <RotateCw aria-hidden="true" className="size-3 shrink-0" strokeWidth={1.75} />
            </button>
          ) : null}

          {classificationCount > 0 ? (
            <Link
              className="
                inline-flex studio-press items-center gap-2 rounded-full border border-accent/25
                bg-accent-soft/60 px-3.5 py-1.5 text-xs font-medium text-foreground
                transition-colors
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
    </section>
  );
};
