import { describe, expect, it } from 'vitest';

import type { ReadingProgress } from '~/shared/types/reading-progress';
import { formatReadingProgressLabel } from '~/utils/readingProgressLabel';

const progress: ReadingProgress = {
  version: 1,
  contentType: 'manga',
  chapterId: 101,
  chapterNo: 21,
  updatedAt: 1,
  position: { kind: 'manga', pageIndex: 0, totalPages: 20 },
};
describe('继续阅读章节序号', () => {
  it('删除后重传的第一章不显示历史编号 21', () => {
    expect(formatReadingProgressLabel(progress, [{ id: 101 }, { id: 102 }])).toBe(
      '第 1 章 · 1/20 页',
    );
  });
  it('目录调整顺序后按当前顺序显示，保留阅读页码', () => {
    expect(formatReadingProgressLabel(progress, [{ id: 102 }, { id: 101 }])).toBe(
      '第 2 章 · 1/20 页',
    );
  });
  it('小说使用当前目录序号并保留百分比', () => {
    expect(
      formatReadingProgressLabel(
        {
          ...progress,
          contentType: 'novel',
          position: {
            kind: 'novel',
            percentage: 0.42,
            anchorIndex: 2,
            offsetRatio: 0,
          },
        },
        [{ id: 101 }],
      ),
    ).toBe('第 1 章 · 42%');
  });
  it('已删除章节或没有进度时不显示旧序号', () => {
    expect(formatReadingProgressLabel(progress, [{ id: 102 }])).toBe('');
    expect(formatReadingProgressLabel(null, [{ id: 101 }])).toBe('');
  });
});
