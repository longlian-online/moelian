import { Button, Checkbox, Spinner, toast } from '@heroui/react';
import { safe } from '@orpc/client';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, PenLine, Sparkles } from 'lucide-react';
import { useState } from 'react';

import { StatusBadge } from '@/components/StatusBadge';
import {
  formatChapterSizeMeta,
  resolveChapterErrorMessage,
} from '@/features/chapters/chapter-guards';
import { ChapterRenameDialog } from '@/features/chapters/ChapterRenameDialog';
import type { ChapterRenameTarget } from '@/features/chapters/ChapterRenameDialog';
import { invalidateWorkChapterCaches } from '@/features/works/work-cache';
import { isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { PublishStatus } from '@moelian/contracts/common';

import type { UploadTask } from './types';
import { useUploadCenterStore } from './upload-center.store';

export interface UploadCompletionBarProps {
  readonly task: UploadTask;
}

export const UploadCompletionBar = ({ task }: UploadCompletionBarProps) => {
  const markChaptersPublished = useUploadCenterStore((state) => state.markChaptersPublished);
  const updateCompletedChapterTitle = useUploadCenterStore(
    (state) => state.updateCompletedChapterTitle,
  );
  const dismissTask = useUploadCenterStore((state) => state.dismissTask);

  const [publishWork, setPublishWork] = useState(true);
  const [isPublishing, setIsPublishing] = useState(false);
  const [renameTarget, setRenameTarget] = useState<ChapterRenameTarget | null>(null);

  const unpublishedChapterIds = task.chapters
    .filter((chapter) => chapter.completed === true && chapter.published !== true)
    .map((chapter) => chapter.chapterId)
    .filter((id): id is number => id !== undefined);

  const allPublished = unpublishedChapterIds.length === 0;

  const liveWorkQuery = useQuery({
    ...orpc.admin.works.get.queryOptions({
      input: { params: { id: task.work.workId } },
    }),
    enabled: !allPublished,
    staleTime: 30_000,
    retry: false,
  });

  const effectiveWorkStatus = liveWorkQuery.data?.status ?? task.work.workStatus;
  const isWorkDraft = effectiveWorkStatus === PublishStatus.Draft;

  const handlePublishBatch = async (): Promise<void> => {
    if (isPublishing || unpublishedChapterIds.length === 0) {
      return;
    }
    setIsPublishing(true);
    const shouldPublishWork = isWorkDraft && publishWork;
    const { data, error } = await safe(
      orpcClient.admin.chapters.batchUpdateStatus({
        params: { workId: task.work.workId },
        body: {
          chapterIds: unpublishedChapterIds,
          status: PublishStatus.Published,
          publishWork: shouldPublishWork,
        },
      }),
    );
    setIsPublishing(false);

    if (error !== null) {
      if (isSessionInvalidatedError(error)) {
        return;
      }
      toast.danger(resolveChapterErrorMessage(error, '发布章节失败，请稍后重试'));
      return;
    }

    invalidateWorkChapterCaches(queryClient, task.work.workId);
    markChaptersPublished(task.id, unpublishedChapterIds, data.workStatus);
    toast.success(
      shouldPublishWork && data.workStatus === PublishStatus.Published
        ? `已发布 ${data.affectedCount} 话并同步上架《${task.work.workTitle}》`
        : `已发布本批 ${data.affectedCount} 话章节`,
    );
  };

  return (
    <div
      className="flex flex-col gap-4 rounded-2xl border border-accent/25 bg-accent-soft/25 p-4"
      data-testid="upload-completion-bar"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <CheckCircle2
            aria-hidden="true"
            className="mt-0.5 size-5 shrink-0 text-success"
            strokeWidth={1.75}
          />
          <div>
            <h3 className="text-sm font-semibold text-foreground">
              {task.mode === 'replace'
                ? '章节内容替换已入库'
                : `本批 ${task.chapters.length} 话已全部校验入库`}
            </h3>
            <p className="mt-0.5 text-xs text-muted">
              本地图片与预览缓存已自动释放，可在此直接改名或一键发布。
            </p>
          </div>
        </div>
        <Button size="sm" type="button" variant="tertiary" onPress={() => dismissTask(task.id)}>
          移除卡片
        </Button>
      </div>

      <div className="flex flex-col gap-2">
        {task.chapters.map((chapter) => {
          const { chapterId } = chapter;
          return (
            <div
              key={chapter.clientId}
              className="
                flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/75
                bg-surface px-3 py-2 text-xs
              "
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="truncate font-medium text-foreground">{chapter.title}</span>
                <span className="shrink-0 text-muted tabular-nums">
                  {formatChapterSizeMeta(
                    task.work.contentType,
                    chapter.pageCount,
                    chapter.wordCount,
                  )}
                </span>
                <StatusBadge tone={chapter.published === true ? 'success' : 'neutral'}>
                  {chapter.published === true ? '已发布' : '草稿'}
                </StatusBadge>
              </div>

              {chapterId !== undefined ? (
                <Button
                  aria-label={`快速改名 ${chapter.title}`}
                  size="sm"
                  type="button"
                  variant="ghost"
                  onPress={() =>
                    setRenameTarget({
                      id: chapterId,
                      title: chapter.title,
                    })
                  }
                >
                  <PenLine aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  快速改名
                </Button>
              ) : null}
            </div>
          );
        })}
      </div>

      {!allPublished ? (
        <div
          className="
            flex flex-wrap items-center justify-between gap-3 border-t border-separator/80 pt-3
          "
        >
          {isWorkDraft ? (
            <Checkbox
              isDisabled={isPublishing}
              isSelected={publishWork}
              variant="secondary"
              onChange={setPublishWork}
            >
              <Checkbox.Content>
                <Checkbox.Control className="border border-border">
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <span className="text-xs font-medium text-foreground">
                  同时上架《{task.work.workTitle}》
                </span>
              </Checkbox.Content>
            </Checkbox>
          ) : (
            <span className="text-xs text-muted">作品当前已上架，发布后读者可立即阅读</span>
          )}

          <Button
            isPending={isPublishing}
            size="sm"
            type="button"
            variant="primary"
            onPress={() => void handlePublishBatch()}
          >
            {({ isPending }) =>
              isPending ? (
                <>
                  <Spinner color="current" size="sm" />
                  <span>发布中…</span>
                </>
              ) : (
                <>
                  <Sparkles aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
                  <span>立即发布本批 {unpublishedChapterIds.length} 话</span>
                </>
              )
            }
          </Button>
        </div>
      ) : (
        <div
          className="
            flex items-center justify-between gap-2 border-t border-separator/80 pt-3 text-xs
            text-success
          "
        >
          <span>
            {task.mode === 'replace' ? '章节内容已替换并同步上线' : '本批章节均已发布上线'}
          </span>
          <Button size="sm" type="button" variant="secondary" onPress={() => dismissTask(task.id)}>
            完成并关闭卡片
          </Button>
        </div>
      )}

      <ChapterRenameDialog
        isOpen={renameTarget !== null}
        target={renameTarget}
        workId={task.work.workId}
        onOpenChange={(open) => {
          if (!open) {
            setRenameTarget(null);
          }
        }}
        onRenamed={(chapterId, nextTitle) => {
          updateCompletedChapterTitle(task.id, chapterId, nextTitle);
        }}
      />
    </div>
  );
};
