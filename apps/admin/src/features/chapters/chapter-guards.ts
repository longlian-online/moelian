import { isDefinedError, ORPCError } from '@orpc/client';

import { extractOrpcErrorCode } from '@/lib/orpc';
import { ContentType, PublishStatus } from '@moelian/contracts/common';
import { APP_ERRORS } from '@moelian/contracts/errors';
import type { AppErrorCode } from '@moelian/contracts/errors';

interface ChapterDowngradeCheckInput {
  readonly workStatus: PublishStatus;
  readonly workPublishedChapterCount: number;
  readonly targetChapters: ReadonlyArray<{ readonly status: PublishStatus }>;
}

const CHAPTER_ERROR_OVERRIDES: ReadonlyMap<string, string> = new Map<AppErrorCode, string>([
  ['RESOURCE_NOT_READY', '该章节资源尚未就绪，暂无法执行此操作'],
]);

const KNOWN_APP_ERROR_MESSAGES: ReadonlyMap<string, string> = new Map<string, string>(
  Object.entries(APP_ERRORS).map(([code, spec]) => [code, spec.message]),
);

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
): string => {
  if (error instanceof ORPCError && isDefinedError(error)) {
    const code = extractOrpcErrorCode(error);
    if (code !== undefined) {
      const overridden = CHAPTER_ERROR_OVERRIDES.get(code);
      if (overridden !== undefined) {
        return overridden;
      }
      const mapped = KNOWN_APP_ERROR_MESSAGES.get(code);
      if (mapped !== undefined) {
        return mapped;
      }
    }
    const trimmed = error.message.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return fallback;
};
