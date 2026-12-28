import { Link } from '@tanstack/react-router';
import { AlertCircle, ArrowRight, RotateCw } from 'lucide-react';

import type { AnalyticsPulseOutput } from '@moelian/contracts/admin';

export interface OverviewTodoStripProps {
  pulse?: AnalyticsPulseOutput;
  pulseError?: unknown;
  pulseLoading?: boolean;
  onRetryPulse?: () => void;
}

export const OverviewTodoStrip = ({
  pulse,
  pulseError,
  pulseLoading = false,
  onRetryPulse,
}: OverviewTodoStripProps) => {
  const readyDraftChapterCount = pulse?.readyDraftChapterCount ?? 0;
  const worksWithReadyDraftCount = pulse?.worksWithReadyDraftCount ?? 0;
  const hasPulseError = pulseError !== undefined && pulseError !== null && pulse === undefined;
  const hasTodoCapsules = readyDraftChapterCount > 0 || hasPulseError;

  if (pulseLoading || !hasTodoCapsules) {
    return null;
  }

  return (
    <div
      aria-label="站务待办"
      className="flex flex-wrap items-center gap-2"
      data-testid="overview-todo-strip"
    >
      {readyDraftChapterCount > 0 ? (
        <Link
          className="
            inline-flex h-8 studio-press items-center gap-1.5 rounded-full border border-warning/35
            bg-warning-soft/55 px-3 text-xs font-medium whitespace-nowrap text-foreground
            transition-colors
            hover:bg-warning-soft
          "
          search={{ hasReadyDraft: true }}
          to="/works"
        >
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-warning" />
          <span className="tabular-nums">
            待发草稿 {readyDraftChapterCount} 话（{worksWithReadyDraftCount} 部）
          </span>
          <ArrowRight aria-hidden="true" className="size-3.5 text-muted" strokeWidth={1.75} />
        </Link>
      ) : null}

      {hasPulseError ? (
        <button
          className="
            inline-flex h-8 studio-press items-center gap-1.5 rounded-full border border-danger/30
            bg-danger-soft/50 px-3 text-xs font-medium whitespace-nowrap text-danger-soft-foreground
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
    </div>
  );
};
