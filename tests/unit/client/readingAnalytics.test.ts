import { expect, test } from 'vitest';

import { getReadingSession, isMangaChapterEnd } from '~/utils/readingAnalytics';

test('同一作品连续切章保留会话，换作品或闲置三十分钟后开启新会话', () => {
  const first = getReadingSession(null, 7, 1000);
  const next = getReadingSession(first, 7, 2000);
  expect(next.id).toBe(first.id);
  expect(next.lastActivityAt).toBe(2000);
  expect(getReadingSession(next, 8, 3000).id).not.toBe(first.id);
  expect(getReadingSession(next, 7, 2000 + 30 * 60 * 1000).id).not.toBe(first.id);
});

test('双页阅读以最后一组覆盖末页为准', () => {
  expect(isMangaChapterEnd(2, 4, true)).toBe(true);
  expect(isMangaChapterEnd(2, 5, true)).toBe(false);
  expect(isMangaChapterEnd(4, 5, true)).toBe(true);
  expect(isMangaChapterEnd(2, 4, false)).toBe(false);
  expect(isMangaChapterEnd(3, 4, false)).toBe(true);
  expect(isMangaChapterEnd(0, 0, false)).toBe(false);
});
