import { resolveOrpcErrorMessage } from '@/lib/orpc/error';
import type { OrpcErrorOverrides } from '@/lib/orpc/error';
import { ContentType, PublishStatus } from '@moelian/contracts/common';

interface ChapterDowngradeCheckInput {
  workStatus: PublishStatus;
  workPublishedChapterCount: number;
  targetChapters: Array<{ status: PublishStatus }>;
}

export const CHAPTER_ERROR_OVERRIDES: OrpcErrorOverrides = {
  RESOURCE_NOT_READY: '该章节资源尚未就绪，暂无法执行此操作',
};

export const formatChapterSizeMeta = (
  contentType: ContentType,
  pageCount: number | null | undefined,
  wordCount: number | null | undefined,
): string => {
  if (contentType === ContentType.Manga) {
    return `${pageCount ?? 0} 页`;
  }
  return wordCount !== null && wordCount !== undefined
    ? `${wordCount.toLocaleString('zh-CN')} 字`
    : '未统计';
};

/** 滤镜无关末章降级预检：直接对比单作详情的已发布章数，避免 q/status 筛选导致误判。 */
export const willChaptersActionUnpublishWork = ({
  workStatus,
  workPublishedChapterCount,
  targetChapters,
}: ChapterDowngradeCheckInput): boolean => {
  if (workStatus !== PublishStatus.Published || workPublishedChapterCount <= 0) {
    return false;
  }
  const affectedPublishedCount = targetChapters.filter(
    (chapter) => chapter.status === PublishStatus.Published,
  ).length;
  return affectedPublishedCount >= workPublishedChapterCount;
};

export const formatDowngradeConfirmMessage = (
  workTitle: string,
  actionLabel: string,
  chapterCount: number,
): string =>
  `继续操作将同步把《${workTitle}》转为草稿（从主站下架）。\n本次将${actionLabel} ${chapterCount} 话章节，确认继续吗？`;

export const resolveChapterErrorMessage = (
  error: unknown,
  fallback = '操作失败，请稍后重试',
): string => resolveOrpcErrorMessage(error, fallback, { overrides: CHAPTER_ERROR_OVERRIDES });
