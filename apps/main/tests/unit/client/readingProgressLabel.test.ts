import { describe, expect, it } from 'vitest';

import type { UserReadingProgressSummary } from '@moelian/contracts/user';
import { formatReadingProgressLabel } from '~/utils/readingProgressLabel';

describe('formatReadingProgressLabel', () => {
  it('按当前公开章节目录序号格式化漫画阅读进度', () => {
    const progress: UserReadingProgressSummary = {
      chapterId: 102,
      chapterTitle: '第12话',
      chapterIndex: 12,
      chapterAvailable: true,
      lastReadAt: '2026-12-17T00:00:00.000Z',
      position: { kind: 'manga', pageIndex: 2, totalPages: 24 },
    };

    expect(formatReadingProgressLabel(progress, [{ id: 101 }, { id: 102 }])).toBe(
      '第 2 话 · 3/24 页',
    );
    expect(formatReadingProgressLabel(progress, [{ id: 102 }, { id: 101 }])).toBe(
      '第 1 话 · 3/24 页',
    );
    expect(
      formatReadingProgressLabel(
        { ...progress, position: { kind: 'manga', pageIndex: 0, totalPages: 0 } },
        [{ id: 102 }],
      ),
    ).toBe('第 1 话');
  });

  it('格式化小说阅读百分比', () => {
    expect(
      formatReadingProgressLabel(
        {
          chapterId: 201,
          chapterTitle: '序章',
          chapterIndex: 1,
          chapterAvailable: true,
          lastReadAt: '2026-12-17T00:00:00.000Z',
          position: { kind: 'novel', percentage: 0.456, anchorIndex: 4, offsetRatio: 0.2 },
        },
        [{ id: 201 }],
      ),
    ).toBe('第 1 章 · 46%');
  });

  it('章节不在目录或不可用时返回空文案', () => {
    const progress: UserReadingProgressSummary = {
      chapterId: 101,
      chapterTitle: '第1话',
      chapterIndex: 1,
      chapterAvailable: true,
      lastReadAt: '2026-12-17T00:00:00.000Z',
      position: { kind: 'manga', pageIndex: 0, totalPages: 10 },
    };
    expect(formatReadingProgressLabel(progress, [{ id: 102 }])).toBe('');
    expect(
      formatReadingProgressLabel({ ...progress, chapterId: null, chapterAvailable: false }, [
        { id: 101 },
      ]),
    ).toBe('');
    expect(formatReadingProgressLabel(null, [{ id: 101 }])).toBe('');
  });
});
