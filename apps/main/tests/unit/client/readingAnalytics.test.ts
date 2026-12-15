import { expect, test } from 'vitest';

import {
  computeMangaProgressPct,
  createChapterAttemptTracker,
  createSearchSubmitGuard,
  getReadingSession,
  isMangaChapterEnd,
  resolveMangaViewedPages,
} from '~/utils/readingAnalytics';

test('同一作品连续切章保留会话，换作品或闲置三十分钟后开启新会话', () => {
  const first = getReadingSession(null, 7, 1000);
  const next = getReadingSession(first, 7, 2000);
  expect(next.id).toBe(first.id);
  expect(next.lastActivityAt).toBe(2000);
  expect(getReadingSession(next, 8, 3000).id).not.toBe(first.id);
  expect(getReadingSession(next, 7, 2000 + 30 * 60 * 1000).id).not.toBe(first.id);
});

test('双页阅读以最后一组覆盖末页为准，并准确计算归一化百分比与覆盖页', () => {
  expect(isMangaChapterEnd(2, 4, true)).toBe(true);
  expect(isMangaChapterEnd(2, 5, true)).toBe(false);
  expect(isMangaChapterEnd(4, 5, true)).toBe(true);
  expect(isMangaChapterEnd(2, 4, false)).toBe(false);
  expect(isMangaChapterEnd(3, 4, false)).toBe(true);
  expect(isMangaChapterEnd(0, 0, false)).toBe(false);

  expect(computeMangaProgressPct(0, 10, false)).toBe(10);
  expect(computeMangaProgressPct(9, 10, false)).toBe(100);
  expect(computeMangaProgressPct(2, 4, true)).toBe(100);
  expect(resolveMangaViewedPages(2, 4, true)).toEqual([2, 3]);
  expect(resolveMangaViewedPages(4, 5, true)).toEqual([4]);
});

test('漫画历史末页恢复 0 秒不误触发 chapter_complete，离开末页再回或活跃满 3 秒后才完读，退出仅上报 1 次', () => {
  const resumedAtEnd = createChapterAttemptTracker({
    totalUnits: 20,
    initialAtEnd: true,
    initialProgressPct: 100,
    initialViewedUnits: [19],
  });

  // 初始挂载 watch 立即回调末页，0 翻页且 0 秒活跃不得误记完读
  expect(
    resumedAtEnd.recordProgress({
      atEnd: true,
      progressPct: 100,
      viewedUnits: [19],
    }),
  ).toBe(false);
  expect(resumedAtEnd.addActiveDuration(1_500)).toBe(false);
  expect(resumedAtEnd.getSnapshot().completed).toBe(false);

  // 翻回前一页再翻回末页，视为真实阅读动作触发完读
  expect(
    resumedAtEnd.recordProgress({
      atEnd: false,
      progressPct: 95,
      viewedUnits: [18],
    }),
  ).toBe(false);
  expect(
    resumedAtEnd.recordProgress({
      atEnd: true,
      progressPct: 100,
      viewedUnits: [19],
    }),
  ).toBe(true);
  // 同一 attempt 再次到达末页不重复触发完读
  expect(
    resumedAtEnd.recordProgress({
      atEnd: true,
      progressPct: 100,
      viewedUnits: [19],
    }),
  ).toBe(false);

  const exitPayload = resumedAtEnd.consumeExit('back_detail', 'manga_single_rtl');
  expect(exitPayload).toEqual({
    readerMode: 'manga_single_rtl',
    maxProgressPct: 100,
    exitProgressPct: 100,
    viewedUnits: 2,
    totalUnits: 20,
    activeDurationMs: 1_500,
    completed: true,
    exitReason: 'back_detail',
  });
  // visibilitychange / pagehide / unmount 多钩子并发时保证单次幂等
  expect(resumedAtEnd.consumeExit('page_hide', 'manga_single_rtl')).toBeNull();

  // 另一分支：初始即在末页但用户真实停留满 3 秒，允许触发完读
  const stayAtEnd = createChapterAttemptTracker({
    totalUnits: 1,
    initialAtEnd: true,
    initialProgressPct: 100,
    initialViewedUnits: [0],
  });
  expect(stayAtEnd.addActiveDuration(2_999)).toBe(false);
  expect(stayAtEnd.addActiveDuration(1)).toBe(true);
});

test('中途弃读保留历史最大进度 maxProgressPct 与当前离开进度 exitProgressPct', () => {
  const tracker = createChapterAttemptTracker({
    totalUnits: 10,
    initialAtEnd: false,
    initialProgressPct: 10,
    initialViewedUnits: [0],
  });

  expect(
    tracker.recordProgress({
      atEnd: false,
      progressPct: 70,
      viewedUnits: [1, 2, 3, 4, 5, 6],
    }),
  ).toBe(false);
  expect(
    tracker.recordProgress({
      atEnd: false,
      progressPct: 30,
      viewedUnits: [2],
    }),
  ).toBe(false);
  tracker.addActiveDuration(8_400);

  expect(tracker.consumeExit('page_hide', 'novel_scroll')).toEqual({
    readerMode: 'novel_scroll',
    maxProgressPct: 70,
    exitProgressPct: 30,
    viewedUnits: 7,
    totalUnits: 10,
    activeDurationMs: 8_400,
    completed: false,
    exitReason: 'page_hide',
  });
});

test('搜索词去重器在 30s 窗口内按 visitId + tab + 归一化词去重，跨 tab 或超时后重新上报', () => {
  const guard = createSearchSubmitGuard(30_000);
  expect(guard.shouldReport('v1', '  Yuri ', 'all', 1_000)).toBe(true);
  expect(guard.shouldReport('v1', 'yuri', 'all', 15_000)).toBe(false);
  expect(guard.shouldReport('v1', 'yuri', 'manga', 15_000)).toBe(true);
  expect(guard.shouldReport('v2', 'yuri', 'all', 15_000)).toBe(true);
  expect(guard.shouldReport('v1', 'yuri', 'all', 31_000)).toBe(true);
});
