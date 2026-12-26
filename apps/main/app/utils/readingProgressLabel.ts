import type { UserReadingProgressSummary } from '@moelian/contracts/user';

export const formatReadingProgressLabel = (
  progress: UserReadingProgressSummary | null,
  chapters: Array<{ id: number }>,
): string => {
  if (!progress?.chapterAvailable || progress.chapterId === null) return '';
  // 历史入库编号可能有空洞，阅读序号以当前公开目录为准。
  const chapterIndex = chapters.findIndex((chapter) => chapter.id === progress.chapterId);
  if (chapterIndex < 0) return '';
  const chapterNo = chapterIndex + 1;
  if (progress.position.kind === 'manga') {
    if (progress.position.totalPages <= 0) {
      return `第 ${chapterNo} 话`;
    }
    return `第 ${chapterNo} 话 · ${progress.position.pageIndex + 1}/${progress.position.totalPages} 页`;
  }
  return `第 ${chapterNo} 章 · ${Math.round(progress.position.percentage * 100)}%`;
};
