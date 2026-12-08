import { Button, Skeleton } from '@heroui/react';
import { AlertTriangle, Eraser, RotateCcw, Save, Sparkles } from 'lucide-react';

import { StatusBadge } from '@/components/StatusBadge';
import { NovelEditorSkeleton } from '@/features/chapters/NovelEditorSkeleton';
import { formatByteSize } from '@/lib/format';
import { cn } from '@/lib/tv';
import type { AdminStagingUnitListItem } from '@moelian/contracts/admin';

const MAX_SKELETON_MANGA_ROWS = 2;
const MANGA_SKELETON_IDS = [
  'm1',
  'm2',
  'm3',
  'm4',
  'm5',
  'm6',
  'm7',
  'm8',
  'm9',
  'm10',
  'm11',
  'm12',
  'm13',
  'm14',
] as const;
const COLD_DOCUMENT_LINES: ReadonlyArray<{ readonly id: string; readonly widthClass: string }> = [
  { id: 'cold-1', widthClass: 'w-11/12' },
  { id: 'cold-2', widthClass: 'w-full' },
  { id: 'cold-3', widthClass: 'w-5/6' },
  { id: 'cold-4', widthClass: 'w-2/3' },
];

export interface StagingMangaPendingBodyProps {
  readonly summary: AdminStagingUnitListItem;
  readonly columns: number;
  readonly showSkeleton: boolean;
}

export const StagingMangaPendingBody = ({
  summary,
  columns,
  showSkeleton,
}: StagingMangaPendingBodyProps) => {
  const cardCount = Math.max(
    1,
    Math.min(
      summary.fileCount > 0 ? summary.fileCount : columns,
      columns * MAX_SKELETON_MANGA_ROWS,
      MANGA_SKELETON_IDS.length,
    ),
  );

  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      data-columns={columns}
      data-testid="staging-manga-pending-body"
    >
      <div
        className="
          flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-separator/80
          bg-surface-secondary/30 px-5 py-3
        "
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
          <div
            className="
              flex min-w-52 flex-1 items-center gap-2
              sm:max-w-96
            "
          >
            <span className="shrink-0 text-xs font-medium text-muted">章节名</span>
            <div
              className="
                flex h-8 min-w-0 flex-1 items-center rounded-field border border-border/80
                bg-default/75 px-3 text-sm text-field-foreground
              "
            >
              <span className="truncate">{summary.title}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-muted tabular-nums">
            <StatusBadge tone="neutral">
              保留 {summary.keptCount} / {summary.fileCount} 页
            </StatusBadge>
            <span>{formatByteSize(summary.totalSize)}</span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <Button isDisabled size="sm" type="button" variant="tertiary">
            <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            还原
          </Button>
          <Button isDisabled size="sm" type="button" variant="primary">
            <Save aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            保存修改
          </Button>
        </div>
      </div>

      {summary.flaggedCount > 0 ? (
        <div
          className="
            flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-warning/30
            bg-warning-soft/55 px-5 py-2 text-xs
          "
        >
          <div className="flex items-center gap-2 text-warning-soft-foreground">
            <AlertTriangle
              aria-hidden="true"
              className="size-4 shrink-0 text-warning"
              strokeWidth={1.75}
            />
            <span className="tabular-nums">
              检测到 {summary.flaggedCount} 页疑似汉化组尾页或招募页（当前仍保留{' '}
              {summary.flaggedCount} 页）
            </span>
          </div>
          <Button isDisabled size="sm" type="button" variant="secondary">
            <Sparkles aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            一键反选全部疑似尾页
          </Button>
        </div>
      ) : null}

      <div className="studio-scrollbar min-h-0 flex-1 overflow-y-auto px-5 py-4">
        {showSkeleton ? (
          <output
            aria-busy="true"
            aria-label="正在加载漫画页预览"
            className="studio-skeleton-group grid w-full gap-2.5 studio-fade-in"
            data-testid="staging-manga-skeleton-grid"
            style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
          >
            {MANGA_SKELETON_IDS.slice(0, cardCount).map((cardId) => (
              <div
                key={cardId}
                className="
                  flex flex-col overflow-hidden rounded-xl border border-border/80 bg-surface
                "
              >
                <Skeleton className="aspect-3/4 w-full rounded-none" />
                <div className="flex flex-col gap-1.5 p-2">
                  <div className="flex flex-col gap-1">
                    <Skeleton className="h-3.5 w-3/4 rounded-sm" />
                    <Skeleton className="h-3 w-1/2 rounded-sm" />
                  </div>
                  <div className="flex items-center justify-between gap-1 pt-0.5">
                    <Skeleton className="h-5 w-14 rounded-md" />
                    <Skeleton className="h-5 w-11 rounded-md" />
                  </div>
                </div>
              </div>
            ))}
          </output>
        ) : (
          <output
            aria-busy="true"
            aria-label="正在加载漫画页预览"
            className="block min-h-64"
            data-testid="staging-manga-pending-blank"
          />
        )}
      </div>
    </div>
  );
};

export interface StagingNovelPendingBodyProps {
  readonly summary: AdminStagingUnitListItem;
  readonly showSkeleton: boolean;
}

export const StagingNovelPendingBody = ({
  summary,
  showSkeleton,
}: StagingNovelPendingBodyProps) => (
  <div
    className="flex min-h-0 flex-1 flex-col overflow-hidden"
    data-testid="staging-novel-pending-body"
  >
    <div
      className="
        flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-separator/80
        bg-surface-secondary/30 px-5 py-3
      "
    >
      <div
        className="
          flex min-w-52 flex-1 items-center gap-2
          sm:max-w-105
        "
      >
        <span className="shrink-0 text-xs font-medium text-muted">章节名</span>
        <div
          className="
            flex h-8 min-w-0 flex-1 items-center rounded-field border border-border/80 bg-default/75
            px-3 text-sm text-field-foreground
          "
        >
          <span className="truncate">{summary.title}</span>
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <Button isDisabled size="sm" type="button" variant="secondary">
          <Eraser aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          清理空白段
        </Button>
        <Button isDisabled size="sm" type="button" variant="tertiary">
          <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          还原
        </Button>
        <Button isDisabled size="sm" type="button" variant="primary">
          <Save aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
          保存修改
        </Button>
      </div>
    </div>

    <div
      className="
        studio-scrollbar min-h-0 flex-1 overflow-y-auto p-6
        sm:p-8
      "
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
        <NovelEditorSkeleton showSkeleton={showSkeleton} wordCount={summary.wordCount} />
      </div>
    </div>
  </div>
);

export interface StagingColdLoadingCanvasProps {
  readonly showBodySkeleton: boolean;
  readonly className?: string;
}

export const StagingColdLoadingCanvas = ({
  showBodySkeleton,
  className,
}: StagingColdLoadingCanvasProps) => (
  <section
    aria-label="全画布编审工作区"
    className={cn('flex min-h-0 flex-1 flex-col overflow-hidden bg-background', className)}
    data-testid="staging-unit-canvas-loading"
  >
    <div
      className="
        studio-skeleton-group flex shrink-0 flex-wrap items-center justify-between gap-3 border-b
        border-separator/80 bg-surface/95 px-4 py-3
        sm:px-5
      "
    >
      <div className="flex items-center gap-2">
        <Skeleton className="h-5 w-12 rounded-full" />
        <Skeleton className="h-5 w-16 rounded-full" />
        <Skeleton className="h-5 w-20 rounded-full" />
        <Skeleton className="h-6 w-36 rounded-full" />
      </div>
      <div className="flex items-center gap-1.5">
        <Skeleton className="h-8 w-16 rounded-lg" />
        <Skeleton className="h-8 w-24 rounded-lg" />
        <Skeleton className="h-8 w-20 rounded-lg" />
      </div>
    </div>

    <div
      className="
        studio-skeleton-group flex shrink-0 flex-wrap items-center justify-between gap-3 border-b
        border-separator/80 bg-surface-secondary/30 px-5 py-3
      "
    >
      <div className="flex items-center gap-2">
        <Skeleton className="h-4 w-10 rounded-sm" />
        <Skeleton className="h-8 w-64 rounded-field" />
      </div>
      <div className="flex items-center gap-2">
        <Skeleton className="h-8 w-16 rounded-lg" />
        <Skeleton className="h-8 w-22 rounded-lg" />
      </div>
    </div>

    <div
      className="
        studio-scrollbar min-h-0 flex-1 overflow-y-auto p-6
        sm:p-8
      "
    >
      {showBodySkeleton ? (
        <output
          aria-busy="true"
          aria-label="正在加载暂存章节"
          className="
            studio-skeleton-group mx-auto flex w-full max-w-3xl flex-col gap-6 studio-fade-in
          "
        >
          <div className="flex items-center justify-between border-b border-separator/70 pb-3">
            <Skeleton className="h-4 w-40 rounded-sm" />
            <Skeleton className="h-7 w-28 rounded-lg" />
          </div>
          <div className="flex flex-col gap-4.5 py-2">
            {COLD_DOCUMENT_LINES.map((line) => (
              <Skeleton key={line.id} className={cn('h-3.5 rounded-sm', line.widthClass)} />
            ))}
          </div>
        </output>
      ) : (
        <output aria-busy="true" aria-label="正在加载暂存章节" className="block min-h-64" />
      )}
    </div>
  </section>
);
