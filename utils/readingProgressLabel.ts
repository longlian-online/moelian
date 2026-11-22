import type { ReadingProgress } from '~/shared/types/reading-progress';

export const formatReadingProgressLabel = (
  progress: ReadingProgress | null,
  chapters: ReadonlyArray<{ id: number }>,
): string => {
  if (!progress) return '';
  // 历史入库编号及本地缓存可能有空洞，阅读序号以当前公开目录为准。
  const chapterIndex = chapters.findIndex((chapter) => chapter.id === progress.chapterId);
  if (chapterIndex < 0) return '';
  const chapterNo = chapterIndex + 1;
  if (progress.position.kind === 'manga') {
    return `第 ${chapterNo} 章 · ${progress.position.pageIndex + 1}/${progress.position.totalPages} 页`;
  }
  return `第 ${chapterNo} 章 · ${Math.round(progress.position.percentage * 100)}%`;
};
