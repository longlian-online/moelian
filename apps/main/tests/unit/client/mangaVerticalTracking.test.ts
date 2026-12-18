import { describe, expect, it } from 'vitest';

import { resolvePreloadPolicy } from '~/lib/manga/preload-policy';
import {
  buildVerticalPreloadTargets,
  computeAnchoredScrollDelta,
  computeVerticalMountedIndices,
  resolveVerticalActivePage,
} from '~/lib/manga/vertical-tracking';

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
});
