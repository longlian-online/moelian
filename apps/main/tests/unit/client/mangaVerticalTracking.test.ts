import { describe, expect, it } from 'vitest';

import {
  buildVerticalPreloadTargets,
  computeSegmentWindowShift,
  computeVerticalMountedIndices,
  resolveVerticalActivePage,
  resolveVerticalChapterLocation,
  resolveVerticalNextChapterLeadPages,
  shouldLoadNextVerticalChapter,
  shouldLoadPrevVerticalChapter,
} from '~/lib/manga/vertical-tracking';
import { computeAnchoredScrollDelta, resolvePreloadPolicy } from '~/lib/reader/preload-policy';

describe('vertical-tracking 纯函数契约', () => {
  it('按视口重心线识别 4000px 超长条漫切片与章末触底页码', () => {
    const active = resolveVerticalActivePage({
      pageRects: [
        { index: 1, top: -2200, bottom: -1200 },
        { index: 2, top: -1200, bottom: 2800 },
        { index: 3, top: 2800, bottom: 3800 },
      ],
      viewportHeight: 800,
      totalPages: 10,
      atDocumentBottom: false,
      fallbackIndex: 0,
    });
    expect(active).toBe(2);

    const bottomActive = resolveVerticalActivePage({
      pageRects: [
        { index: 8, top: -200, bottom: 650 },
        { index: 9, top: 650, bottom: 800 },
      ],
      viewportHeight: 800,
      totalPages: 10,
      atDocumentBottom: true,
      fallbackIndex: 8,
    });
    expect(bottomActive).toBe(9);
  });

  it('常规日漫页按屏幕高度前瞻并在紧邻范围启用解码', () => {
    const desktopPolicy = resolvePreloadPolicy(false);
    const standard = buildVerticalPreloadTargets({
      visibleIndices: [2, 3],
      currentIndex: 2,
      totalPages: 30,
      direction: 1,
      viewportHeight: 900,
      getPageHeight: () => 1000,
      policy: desktopPolicy,
    });

    expect(standard.slice(0, 2)).toEqual([
      { index: 2, priority: 'high', shouldDecode: true },
      { index: 3, priority: 'high', shouldDecode: true },
    ]);
    expect(standard.map((target) => target.index)).toEqual([2, 3, 4, 5, 6, 1]);
    expect(standard.filter((target) => target.shouldDecode).map((target) => target.index)).toEqual([
      2, 3, 4, 5, 1,
    ]);
  });

  it('短分镜受上限封顶、4000px 长切片受下限保底，回滚时自动翻转前瞻方向', () => {
    const desktopPolicy = resolvePreloadPolicy(false);

    const shortPanels = buildVerticalPreloadTargets({
      visibleIndices: [0],
      currentIndex: 0,
      totalPages: 30,
      direction: 1,
      viewportHeight: 900,
      getPageHeight: () => 250,
      policy: desktopPolicy,
    });
    expect(shortPanels.map((target) => target.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);

    const tallStrips = buildVerticalPreloadTargets({
      visibleIndices: [5],
      currentIndex: 5,
      totalPages: 30,
      direction: 1,
      viewportHeight: 900,
      getPageHeight: () => 4000,
      policy: desktopPolicy,
    });
    expect(tallStrips.map((target) => target.index)).toEqual([5, 6, 7, 4]);

    const scrollUp = buildVerticalPreloadTargets({
      visibleIndices: [10],
      currentIndex: 10,
      totalPages: 30,
      direction: -1,
      viewportHeight: 900,
      getPageHeight: () => 1000,
      policy: desktopPolicy,
    });
    expect(scrollUp.map((target) => target.index)).toEqual([10, 9, 8, 7, 11]);
  });

  it('短话全量挂载不回收，超长话仅保留半径窗口与预加载目标', () => {
    const mobilePolicy = resolvePreloadPolicy(true);

    const shortMounted = computeVerticalMountedIndices({
      totalPages: 30,
      currentIndex: 5,
      visibleIndices: [5],
      preloadTargetIndices: [5, 6, 7],
      policy: mobilePolicy,
    });
    expect(shortMounted.size).toBe(30);

    const longMounted = computeVerticalMountedIndices({
      totalPages: 120,
      currentIndex: 50,
      visibleIndices: [50, 51],
      preloadTargetIndices: [50, 51, 52, 53, 54, 55, 49],
      policy: mobilePolicy,
    });
    expect(longMounted.has(50)).toBe(true);
    expect(longMounted.has(40)).toBe(true);
    expect(longMounted.has(60)).toBe(true);
    expect(longMounted.has(0)).toBe(false);
    expect(longMounted.has(119)).toBe(false);
  });

  it('按锚点页视口位移计算老章节补偿差值，规避原生锚定叠补及滑块/恢复期误滚', () => {
    expect(
      computeAnchoredScrollDelta({
        activeTopBefore: 120,
        activeTopAfter: 470,
        isUserSliding: false,
        isRestoring: false,
      }),
    ).toBe(350);

    expect(
      computeAnchoredScrollDelta({
        activeTopBefore: 120,
        activeTopAfter: 120.4,
        isUserSliding: false,
        isRestoring: false,
      }),
    ).toBe(0);

    expect(
      computeAnchoredScrollDelta({
        activeTopBefore: 120,
        activeTopAfter: 470,
        isUserSliding: true,
        isRestoring: false,
      }),
    ).toBe(0);

    expect(
      computeAnchoredScrollDelta({
        activeTopBefore: 120,
        activeTopAfter: 470,
        isUserSliding: false,
        isRestoring: true,
      }),
    ).toBe(0);
  });

  it('按章长与网络策略计算下一章预加载提前页数，且仅在当前最后一段触发防级联', () => {
    const desktop = resolvePreloadPolicy(false);
    const mobile = resolvePreloadPolicy(true);
    const constrained = resolvePreloadPolicy(false, { saveData: true });

    // 短章（<=4 页）立即触发，中长章按 15% 放大并受前瞻上限封顶，弱网收敛至 2 页
    expect(resolveVerticalNextChapterLeadPages(3, desktop)).toBe(3);
    expect(resolveVerticalNextChapterLeadPages(20, desktop)).toBe(4);
    expect(resolveVerticalNextChapterLeadPages(40, desktop)).toBe(6);
    expect(resolveVerticalNextChapterLeadPages(80, desktop)).toBe(8);
    expect(resolveVerticalNextChapterLeadPages(80, mobile)).toBe(6);
    expect(resolveVerticalNextChapterLeadPages(20, constrained)).toBe(2);

    // 20 页章：第 16 页（index 15，剩余 5 页）不触发；第 17 页（index 16，剩余 4 页）触发
    expect(
      shouldLoadNextVerticalChapter({
        activeSegmentIndex: 0,
        loadedSegmentCount: 1,
        activePageIndexInChapter: 15,
        activeChapterPageCount: 20,
        policy: desktop,
      }),
    ).toBe(false);
    expect(
      shouldLoadNextVerticalChapter({
        activeSegmentIndex: 0,
        loadedSegmentCount: 1,
        activePageIndexInChapter: 16,
        activeChapterPageCount: 20,
        policy: desktop,
      }),
    ).toBe(true);

    // 已追加下一章后，若读者仍在上一章则不再重复触发级联拉取
    expect(
      shouldLoadNextVerticalChapter({
        activeSegmentIndex: 0,
        loadedSegmentCount: 2,
        activePageIndexInChapter: 19,
        activeChapterPageCount: 20,
        policy: desktop,
      }),
    ).toBe(false);
  });

  it('向上滚接近章首或常规网络位于第 1 页时预加载上一章，弱网与非首段不误触发', () => {
    const desktop = resolvePreloadPolicy(false);
    const constrained = resolvePreloadPolicy(false, { saveData: true });

    // 20 页章提前量 4 页：向上滚到第 4 页（index 3）触发，第 5 页（index 4）不触发
    expect(
      shouldLoadPrevVerticalChapter({
        activeSegmentIndex: 0,
        loadedSegmentCount: 1,
        activePageIndexInChapter: 4,
        activeChapterPageCount: 20,
        direction: -1,
        policy: desktop,
      }),
    ).toBe(false);
    expect(
      shouldLoadPrevVerticalChapter({
        activeSegmentIndex: 0,
        loadedSegmentCount: 1,
        activePageIndexInChapter: 3,
        activeChapterPageCount: 20,
        direction: -1,
        policy: desktop,
      }),
    ).toBe(true);

    // 常规网络停在章首第 1 页（direction=1）预热上一章；向下离开第 1 页后不再触发
    expect(
      shouldLoadPrevVerticalChapter({
        activeSegmentIndex: 0,
        loadedSegmentCount: 1,
        activePageIndexInChapter: 0,
        activeChapterPageCount: 20,
        direction: 1,
        policy: desktop,
      }),
    ).toBe(true);
    expect(
      shouldLoadPrevVerticalChapter({
        activeSegmentIndex: 0,
        loadedSegmentCount: 1,
        activePageIndexInChapter: 1,
        activeChapterPageCount: 20,
        direction: 1,
        policy: desktop,
      }),
    ).toBe(false);

    // 省流/弱网不在第 1 页主动预热，仅向上滚至前 2 页才触发
    expect(
      shouldLoadPrevVerticalChapter({
        activeSegmentIndex: 0,
        loadedSegmentCount: 1,
        activePageIndexInChapter: 0,
        activeChapterPageCount: 20,
        direction: 1,
        policy: constrained,
      }),
    ).toBe(false);
    expect(
      shouldLoadPrevVerticalChapter({
        activeSegmentIndex: 0,
        loadedSegmentCount: 1,
        activePageIndexInChapter: 1,
        activeChapterPageCount: 20,
        direction: -1,
        policy: constrained,
      }),
    ).toBe(true);

    // 已经前插上一章、当前位于第 2 段时不级联继续前插
    expect(
      shouldLoadPrevVerticalChapter({
        activeSegmentIndex: 1,
        loadedSegmentCount: 2,
        activePageIndexInChapter: 0,
        activeChapterPageCount: 20,
        direction: -1,
        policy: desktop,
      }),
    ).toBe(false);

    // 2 章窗口防乒乓：向上滚不触发下一章，短章首屏不与下一章同时抢占上一章
    expect(
      shouldLoadNextVerticalChapter({
        activeSegmentIndex: 0,
        loadedSegmentCount: 1,
        activePageIndexInChapter: 19,
        activeChapterPageCount: 20,
        direction: -1,
        policy: desktop,
      }),
    ).toBe(false);
    expect(
      shouldLoadPrevVerticalChapter({
        activeSegmentIndex: 0,
        loadedSegmentCount: 1,
        activePageIndexInChapter: 0,
        activeChapterPageCount: 3,
        direction: 1,
        policy: desktop,
      }),
    ).toBe(false);
  });

  it('computeSegmentWindowShift 准确计算 2 章滑动窗口向前/向后裁剪的索引偏移', () => {
    // 向前滑动：[100(3页), 101(4页)] -> [101(4页), 102(5页)]，释放前部 3 页并追加 5 页
    expect(
      computeSegmentWindowShift(
        [
          { chapterId: 100, pageCount: 3 },
          { chapterId: 101, pageCount: 4 },
        ],
        [
          { chapterId: 101, pageCount: 4 },
          { chapterId: 102, pageCount: 5 },
        ],
      ),
    ).toEqual({
      removedFrontPages: 3,
      addedFrontPages: 0,
      removedBackPages: 0,
      addedBackPages: 5,
      indexDelta: -3,
      keptOldEnd: 7,
    });

    // 向后滑动：[101(4页), 102(5页)] -> [100(3页), 101(4页)]，前插 3 页并释放尾部 5 页
    expect(
      computeSegmentWindowShift(
        [
          { chapterId: 101, pageCount: 4 },
          { chapterId: 102, pageCount: 5 },
        ],
        [
          { chapterId: 100, pageCount: 3 },
          { chapterId: 101, pageCount: 4 },
        ],
      ),
    ).toEqual({
      removedFrontPages: 0,
      addedFrontPages: 3,
      removedBackPages: 5,
      addedBackPages: 0,
      indexDelta: 3,
      keptOldEnd: 4,
    });
  });

  it('在多章拼接流中准确映射全局页码到对应章节与章内页码', () => {
    const segments = [
      { chapterId: 101, startIndex: 0, pageCount: 3 },
      { chapterId: 102, startIndex: 3, pageCount: 2 },
    ];
    expect(resolveVerticalChapterLocation(segments, 0)).toEqual({
      segmentIndex: 0,
      chapterId: 101,
      pageIndex: 0,
      pageCount: 3,
    });
    expect(resolveVerticalChapterLocation(segments, 2)).toEqual({
      segmentIndex: 0,
      chapterId: 101,
      pageIndex: 2,
      pageCount: 3,
    });
    expect(resolveVerticalChapterLocation(segments, 3)).toEqual({
      segmentIndex: 1,
      chapterId: 102,
      pageIndex: 0,
      pageCount: 2,
    });
    expect(resolveVerticalChapterLocation(segments, 99)).toEqual({
      segmentIndex: 1,
      chapterId: 102,
      pageIndex: 1,
      pageCount: 2,
    });
    expect(resolveVerticalChapterLocation([], 0)).toBeNull();
  });
});
