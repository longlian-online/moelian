import { describe, expect, it } from 'vitest';

import type {
  UserHistoryItem,
  UserReadingProgressSummary,
  UserShelfItem,
  UserShelfWork,
} from '@moelian/contracts/user';
import {
  formatHistoryPositionText,
  formatHistoryReadTime,
  formatShelfProgressSubtext,
  groupHistoryBySiteDay,
  resolveContinueReadPath,
  resolveHistoryMeterPercent,
  resolveWorkDetailPath,
} from '~/lib/shelf/format';

const createWork = (overrides: Partial<UserShelfWork> = {}): UserShelfWork => ({
  id: 10,
  title: '雪国铁道旅人',
  author: '北川',
  contentType: 'Manga',
  serialStatus: 'Serializing',
  coverUrl: null,
  publishedChapterCount: 12,
  lastChapterPublishedAt: '2026-12-16T08:00:00.000Z',
  ...overrides,
});

const createProgress = (
  overrides: Partial<UserReadingProgressSummary> = {},
): UserReadingProgressSummary => ({
  chapterId: 101,
  chapterTitle: '第3话',
  chapterIndex: 3,
  chapterAvailable: true,
  position: { kind: 'manga', pageIndex: 4, totalPages: 20 },
  lastReadAt: '2026-12-16T16:30:00.000Z',
  ...overrides,
});

const makeHistory = (id: number, lastReadAt: string): UserHistoryItem => ({
  work: createWork({ id }),
  readingProgress: createProgress({ lastReadAt }),
});

describe('lib/shelf/format', () => {
  it('正确解析详情路径、续看路径与章节下架降级路径', () => {
    const manga = createWork({ id: 7, contentType: 'Manga' });
    const novel = createWork({ id: 9, contentType: 'Novel' });

    expect(resolveWorkDetailPath(manga)).toBe('/manga/7');
    expect(resolveWorkDetailPath(novel)).toBe('/novel/9');
    expect(resolveContinueReadPath(manga, createProgress({ chapterId: 88 }))).toBe(
      '/manga/chapter/88',
    );
    expect(
      resolveContinueReadPath(novel, createProgress({ chapterId: null, chapterAvailable: false })),
    ).toBe('/novel/9');
    expect(resolveContinueReadPath(manga, null)).toBe('/manga/7');
  });

  it('格式化书架进度副文本、历史阅读位置与进度条百分比', () => {
    const manga = createWork({ contentType: 'Manga', publishedChapterCount: 12 });
    const novel = createWork({ contentType: 'Novel', publishedChapterCount: 25 });

    const unreadItem: UserShelfItem = {
      work: manga,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: null,
      hasNewChapter: false,
    };
    const readingItem: UserShelfItem = {
      work: novel,
      savedAt: '2026-12-16T00:00:00.000Z',
      readingProgress: createProgress({
        chapterIndex: 8,
        position: { kind: 'novel', percentage: 0.456, anchorIndex: 4, offsetRatio: 0.2 },
      }),
      hasNewChapter: false,
    };

    expect(formatShelfProgressSubtext(unreadItem)).toBe('共 12 话');
    expect(formatShelfProgressSubtext(readingItem)).toBe('8章 / 25章');

    expect(formatHistoryPositionText(manga, createProgress({ chapterIndex: 3 }))).toBe(
      '看到3话/更新至12话',
    );
    expect(
      formatHistoryPositionText(
        novel,
        createProgress({ chapterId: null, chapterIndex: null, chapterAvailable: false }),
      ),
    ).toBe('章节已更新/更新至25章');

    expect(
      resolveHistoryMeterPercent(
        createProgress({ position: { kind: 'manga', pageIndex: 0, totalPages: 100 } }),
      ),
    ).toBe(4);
    expect(
      resolveHistoryMeterPercent(
        createProgress({ position: { kind: 'manga', pageIndex: 9, totalPages: 20 } }),
      ),
    ).toBe(50);
    expect(
      resolveHistoryMeterPercent(
        createProgress({
          position: { kind: 'novel', percentage: 0.736, anchorIndex: 2, offsetRatio: 0.5 },
        }),
      ),
    ).toBe(74);
    expect(resolveHistoryMeterPercent(createProgress({ chapterAvailable: false }))).toBe(0);
  });

  it('按站点时区（北京时间）跨日分组并格式化阅读时间', () => {
    const now = new Date('2026-12-17T02:00:00.000Z');

    expect(formatHistoryReadTime('2026-12-16T16:05:00.000Z')).toBe('00:05');

    const groups = groupHistoryBySiteDay(
      [
        makeHistory(1, '2026-12-16T16:05:00.000Z'),
        makeHistory(2, '2026-12-16T15:55:00.000Z'),
        makeHistory(3, '2026-12-15T04:00:00.000Z'),
        makeHistory(4, '2026-12-10T04:00:00.000Z'),
        makeHistory(5, '2026-11-01T04:00:00.000Z'),
      ],
      now,
    );

    expect(
      groups.map((g) => ({ dateKey: g.dateKey, label: g.label, count: g.items.length })),
    ).toEqual([
      { dateKey: '2026-12-17', label: '今天', count: 1 },
      { dateKey: '2026-12-16', label: '昨天', count: 1 },
      { dateKey: '2026-12-15', label: '前天', count: 1 },
      { dateKey: '2026-12-10', label: '7 天前', count: 1 },
      { dateKey: '2026-11-01', label: '2026-11-01', count: 1 },
    ]);
  });
});
