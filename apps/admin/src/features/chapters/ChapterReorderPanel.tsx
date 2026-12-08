import { Button, Skeleton, Spinner, toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  GripVertical,
  ListOrdered,
  RotateCcw,
  Save,
} from 'lucide-react';
import { useState } from 'react';

import { SortableProvider, useSortableItem } from '@/components/dnd/SortableProvider';
import { EmptyState } from '@/components/EmptyState';
import { ErrorState } from '@/components/ErrorState';
import { StatusBadge } from '@/components/StatusBadge';
import { moveArrayItem } from '@/lib/dnd';
import type { SortableId } from '@/lib/dnd';
import { extractOrpcErrorCode, isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { cn } from '@/lib/tv';
import type { AdminChapterListItem } from '@moelian/contracts/admin';
import { PublishStatus, SortOrder } from '@moelian/contracts/common';
import type { AppErrorCode } from '@moelian/contracts/errors';

import { resolveChapterErrorMessage } from './chapter-guards';

const CHAPTER_ORDER_STALE_CODE: AppErrorCode = 'CHAPTER_ORDER_STALE';

export interface ChapterReorderPanelProps {
  readonly workId: number;
  readonly onExit: () => void;
}

interface DraftOrderState {
  readonly baseKey: string;
  readonly ids: Array<number>;
}

const getChapterId = (chapter: AdminChapterListItem): SortableId => chapter.id;

interface ChapterRowOverlayProps {
  readonly chapter: AdminChapterListItem;
  readonly index: number;
}

const ChapterRowOverlay = ({ chapter, index }: ChapterRowOverlayProps) => (
  <div
    className="
      pointer-events-none flex w-full items-center justify-between gap-3 rounded-xl border
      border-accent bg-surface px-3.5 py-2.5 shadow-xl ring-2 ring-accent/30 select-none
    "
    data-testid="chapter-reorder-drag-overlay"
  >
    <div className="flex min-w-0 items-center gap-2.5">
      <span
        className="
          inline-flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft
          text-accent-soft-foreground
        "
      >
        <GripVertical aria-hidden="true" className="size-4" strokeWidth={1.75} />
      </span>
      <span
        className="
          w-10 shrink-0 rounded-md bg-accent-soft px-1.5 py-0.5 text-center text-xs font-medium
          text-accent-soft-foreground tabular-nums
        "
      >
        #{index + 1}
      </span>
      <span className="truncate text-sm font-medium text-foreground">{chapter.title}</span>
      <StatusBadge
        className="shrink-0 whitespace-nowrap"
        dot
        tone={chapter.status === PublishStatus.Published ? 'success' : 'neutral'}
      >
        {chapter.status === PublishStatus.Published ? '已发布' : '草稿'}
      </StatusBadge>
    </div>
  </div>
);

interface SortableChapterRowProps {
  readonly chapter: AdminChapterListItem;
  readonly index: number;
  readonly total: number;
  readonly disabled: boolean;
  readonly onMove: (from: number, to: number) => void;
}

const SortableChapterRow = ({
  chapter,
  index,
  total,
  disabled,
  onMove,
}: SortableChapterRowProps) => {
  const { ref, handleRef, isDragSource } = useSortableItem({
    id: chapter.id,
    index,
    disabled,
  });

  return (
    <div
      ref={ref}
      className={cn(
        'flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 transition-colors',
        isDragSource
          ? 'border-dashed border-accent/70 bg-accent-soft/20'
          : 'border-border/80 bg-surface',
      )}
      data-chapter-id={chapter.id}
      data-drag-source={isDragSource ? 'true' : 'false'}
      data-testid={`reorder-row-${index + 1}`}
    >
      <div
        className={cn(
          'flex min-w-0 items-center gap-2.5 transition-opacity duration-press',
          isDragSource ? 'opacity-25' : null,
        )}
      >
        <button
          ref={handleRef}
          aria-label={`拖拽排序 ${chapter.title}`}
          className="
            inline-flex size-7 shrink-0 cursor-grab touch-none items-center justify-center
            rounded-lg text-muted
            hover:bg-surface-secondary hover:text-foreground
            active:cursor-grabbing
            disabled:cursor-not-allowed disabled:opacity-40
          "
          disabled={disabled}
          type="button"
        >
          <GripVertical aria-hidden="true" className="size-4" strokeWidth={1.75} />
        </button>

        <span
          className="
            w-10 shrink-0 rounded-md bg-surface-secondary px-1.5 py-0.5 text-center text-xs
            font-medium text-muted tabular-nums
          "
        >
          #{index + 1}
        </span>

        <span className="truncate text-sm font-medium text-foreground">{chapter.title}</span>

        <StatusBadge
          className="shrink-0 whitespace-nowrap"
          dot
          tone={chapter.status === PublishStatus.Published ? 'success' : 'neutral'}
        >
          {chapter.status === PublishStatus.Published ? '已发布' : '草稿'}
        </StatusBadge>
      </div>

      <div
        className={cn(
          'flex shrink-0 items-center gap-1 transition-opacity duration-press',
          isDragSource ? 'opacity-25' : null,
        )}
      >
        <button
          aria-label={`置顶 ${chapter.title}`}
          className="
            inline-flex size-7 items-center justify-center rounded-lg text-muted transition-colors
            hover:bg-surface-secondary hover:text-foreground
            disabled:opacity-35
          "
          disabled={disabled || index === 0}
          title="移至第 1 话"
          type="button"
          onClick={() => onMove(index, 0)}
        >
          <ArrowUpToLine aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
        </button>
        <button
          aria-label={`上移 ${chapter.title}`}
          className="
            inline-flex size-7 items-center justify-center rounded-lg text-muted transition-colors
            hover:bg-surface-secondary hover:text-foreground
            disabled:opacity-35
          "
          disabled={disabled || index === 0}
          title="上移一位"
          type="button"
          onClick={() => onMove(index, index - 1)}
        >
          <ArrowUp aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
        </button>
        <button
          aria-label={`下移 ${chapter.title}`}
          className="
            inline-flex size-7 items-center justify-center rounded-lg text-muted transition-colors
            hover:bg-surface-secondary hover:text-foreground
            disabled:opacity-35
          "
          disabled={disabled || index >= total - 1}
          title="下移一位"
          type="button"
          onClick={() => onMove(index, index + 1)}
        >
          <ArrowDown aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
};

export const ChapterReorderPanel = ({ workId, onExit }: ChapterReorderPanelProps) => {
  const [draftOrder, setDraftOrder] = useState<DraftOrderState | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const ascChaptersQuery = useQuery(
    orpc.admin.chapters.list.queryOptions({
      input: {
        params: { workId },
        query: { order: SortOrder.asc },
      },
    }),
  );

  if (ascChaptersQuery.isPending) {
    return (
      <div className="studio-scrollbar min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-3">
          <Skeleton className="h-14 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
          <Skeleton className="h-12 w-full rounded-xl" />
        </div>
      </div>
    );
  }

  if (ascChaptersQuery.isError) {
    return (
      <ErrorState error={ascChaptersQuery.error} onRetry={() => void ascChaptersQuery.refetch()} />
    );
  }

  const serverItems = ascChaptersQuery.data.items;
  if (serverItems.length === 0) {
    return (
      <EmptyState
        action={
          <Button size="sm" type="button" variant="secondary" onPress={onExit}>
            返回章节列表
          </Button>
        }
        description="当前没有可排章的章节。"
        title="暂无章节"
      />
    );
  }

  const baseIds = serverItems.map((item) => item.id);
  const baseKey = serverItems.map((item) => `${item.id}:${item.sortOrder}`).join(',');
  const effectiveIds = draftOrder?.baseKey === baseKey ? draftOrder.ids : baseIds;
  const chapterMap = new Map(serverItems.map((item) => [item.id, item]));
  const orderedChapters = effectiveIds
    .map((id) => chapterMap.get(id))
    .filter((item): item is AdminChapterListItem => item !== undefined);

  const isDirty = effectiveIds.some((id, index) => id !== baseIds[index]);

  const handleMove = (from: number, to: number): void => {
    const nextIds = moveArrayItem(effectiveIds, from, to);
    if (nextIds === effectiveIds) {
      return;
    }
    setDraftOrder({ baseKey, ids: [...nextIds] });
  };

  const handleSave = async (): Promise<void> => {
    if (isSaving || !isDirty) {
      return;
    }
    setIsSaving(true);
    const { error } = await safe(
      orpcClient.admin.chapters.reorder({
        params: { workId },
        body: { chapterIds: effectiveIds },
      }),
    );
    setIsSaving(false);

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        return;
      }
      const code = extractOrpcErrorCode(error);
      if (code === CHAPTER_ORDER_STALE_CODE) {
        toast.warning(resolveChapterErrorMessage(error, '章节列表已变更，请刷新后重新排章'));
        setDraftOrder(null);
        void queryClient.invalidateQueries({
          queryKey: orpc.admin.chapters.list.key({ input: { params: { workId } } }),
        });
        return;
      }
      toast.danger(resolveChapterErrorMessage(error, '保存章节顺序失败，请稍后重试'));
      return;
    }

    void queryClient.invalidateQueries({
      queryKey: orpc.admin.chapters.list.key({ input: { params: { workId } } }),
    });
    toast.success('章节顺序已保存');
    onExit();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4" data-testid="chapter-reorder-panel">
      <div
        className="
          flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-xl border
          border-accent/30 bg-accent-soft/35 px-4 py-3
        "
      >
        <div className="flex items-center gap-2.5">
          <ListOrdered
            aria-hidden="true"
            className="size-4 shrink-0 text-accent"
            strokeWidth={1.75}
          />
          <div className="text-xs">
            <p className="font-semibold text-foreground">
              调整顺序模式 · 按阅读正序 1 → {orderedChapters.length} 排列，保存后即时生效
            </p>
            <p className="mt-0.5 text-muted">
              当前展示本作全部活跃章节（已自动暂停筛选条件），拖动把手或点击按钮调整顺序。
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            isDisabled={isSaving || !isDirty}
            size="sm"
            type="button"
            variant="ghost"
            onPress={() => setDraftOrder(null)}
          >
            <RotateCcw aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
            还原
          </Button>
          <Button isDisabled={isSaving} size="sm" type="button" variant="tertiary" onPress={onExit}>
            取消
          </Button>
          <Button
            isDisabled={!isDirty}
            isPending={isSaving}
            size="sm"
            type="button"
            variant="primary"
            onPress={() => void handleSave()}
          >
            {({ isPending }) =>
              isPending ? (
                <>
                  <Spinner color="current" size="sm" />
                  <span>保存中…</span>
                </>
              ) : (
                <>
                  <Save aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  <span>保存顺序</span>
                </>
              )
            }
          </Button>
        </div>
      </div>

      <SortableProvider
        disabled={isSaving}
        getItemId={getChapterId}
        items={orderedChapters}
        renderOverlay={(chapter, index) => <ChapterRowOverlay chapter={chapter} index={index} />}
        onCommit={(nextChapters) => {
          if (!isSaving) {
            setDraftOrder({ baseKey, ids: nextChapters.map((item) => item.id) });
          }
        }}
      >
        {({ items: displayChapters }) => (
          <div className="studio-scrollbar min-h-0 flex-1 overflow-y-auto">
            <div className="flex flex-col gap-2 pb-1">
              {displayChapters.map((chapter, index) => (
                <SortableChapterRow
                  key={chapter.id}
                  chapter={chapter}
                  disabled={isSaving}
                  index={index}
                  total={displayChapters.length}
                  onMove={handleMove}
                />
              ))}
            </div>
          </div>
        )}
      </SortableProvider>
    </div>
  );
};
