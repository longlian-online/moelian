import { describe, expect, it } from 'vitest';

import { resolvePreloadPolicy } from '~/lib/manga/preload-policy';
import {
  buildVerticalPreloadTargets,
  computeScrollAnchorDelta,
  computeVerticalMountedIndices,
  resolveVerticalActivePage,
} from '~/lib/manga/vertical-tracking';

describe('vertical-tracking 纯函数契约', () => {
  it('按视口重心线精准识别 4000px 超长条漫切片与章末触底页码', () => {
    // 手机视口 800px，第 2 张 4000px 长切片跨越 [-1200, +2800]（传统 threshold: 0.5 永远无法命中）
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

    // 触底时即便尾页很短，也能准确上报尾页索引触发完读与分类提示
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

  it('空间距离前瞻窗口按页面实际高度自适应：短分镜多加载且受上限封顶，4000px 长切片不超拉', () => {
    const desktopPolicy = resolvePreloadPolicy(false);

    // 1. 常规日漫页（单页约 1000px，视口 900px，前方 3 屏 = 2700px -> 约前瞻 3 页）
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
    // 顺向 4, 5, 6 满 3000px >= 2700px，逆向 1 满 1000px >= 900px
    expect(standard.map((target) => target.index)).toEqual([2, 3, 4, 5, 6, 1]);
    expect(standard.filter((target) => target.shouldDecode).map((target) => target.index)).toEqual([
      2, 3, 4, 5, 1,
    ]);

    // 2. 短分镜条漫（单页仅 250px，视口 900px，前方 3 屏 = 2700px 需 11 页 -> 受 maxAheadPages=8 硬封顶）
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

    // 3. 超长条漫切片（单页 4000px，视口 900px -> 单页即超 3 屏，受 minAheadPages=2 保底后立即停住，不浪费流量）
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

    // 4. 向上回滚时自动翻转前瞻方向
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

  it('短话全量挂载不回收；超长话仅保留窗口内节点且始终涵盖预加载目标', () => {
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

  it('仅在非滑块拖动、非初始恢复且位于视口锚点上方页面高度变化时输出滚动补偿差值', () => {
    expect(
      computeScrollAnchorDelta({
        pageIndex: 4,
        activeIndex: 5,
        rectTopBefore: -600,
        heightBefore: 900,
        heightAfter: 1250,
        isUserSliding: false,
        isRestoring: false,
      }),
    ).toBe(350);

    // 当前页或下方页高度变化不补偿
    expect(
      computeScrollAnchorDelta({
        pageIndex: 5,
        activeIndex: 5,
        rectTopBefore: 0,
        heightBefore: 900,
        heightAfter: 1250,
        isUserSliding: false,
        isRestoring: false,
      }),
    ).toBe(0);

    // 滑块拖动或初始恢复期不补偿
    expect(
      computeScrollAnchorDelta({
        pageIndex: 4,
        activeIndex: 5,
        rectTopBefore: -600,
        heightBefore: 900,
        heightAfter: 1250,
        isUserSliding: true,
        isRestoring: false,
      }),
    ).toBe(0);
    expect(
      computeScrollAnchorDelta({
        pageIndex: 4,
        activeIndex: 5,
        rectTopBefore: -600,
        heightBefore: 900,
        heightAfter: 1250,
        isUserSliding: false,
        isRestoring: true,
      }),
    ).toBe(0);
  });
});
