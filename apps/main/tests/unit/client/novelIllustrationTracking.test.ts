import { describe, expect, it } from 'vitest';

import {
  buildNovelIllustrationPreloadTargets,
  computeNovelIllustrationMountedIndices,
  computeNovelSegmentWindowShift,
  resolveActiveNovelChapterIndex,
  resolveNovelFrameCardStyle,
  shouldLoadNextNovelChapter,
  shouldLoadPrevNovelChapter,
} from '~/lib/novel/illustration-tracking';
import { resolvePreloadPolicy } from '~/lib/reader/preload-policy';

describe('novel illustration-tracking 纯函数契约', () => {
  it('开篇连续彩页堆叠时按视口相交入 P0、顺向 3 屏入 P1 并仅对紧邻页解码', () => {
    const desktopPolicy = resolvePreloadPolicy(false);
    const targets = buildNovelIllustrationPreloadTargets({
      rects: [
        { index: 0, top: 80, bottom: 820 },
        { index: 1, top: 960, bottom: 1680 },
        { index: 2, top: 1800, bottom: 2520 },
        { index: 3, top: 2640, bottom: 3360 },
        { index: 4, top: 3900, bottom: 4620 },
      ],
      viewportHeight: 900,
      direction: 1,
      policy: desktopPolicy,
    });

    // viewportHeight=900, verticalAheadScreens=3 => aheadBudgetPx=2700 (top <= 3600)
    expect(targets).toEqual([
      { index: 0, priority: 'high', shouldDecode: true },
      { index: 1, priority: 'auto', shouldDecode: true },
      { index: 2, priority: 'auto', shouldDecode: true },
      { index: 3, priority: 'auto', shouldDecode: false },
    ]);
  });

  it('长文稀疏插画（相隔 10 屏）在正常网络下低优热身最近 1 张远距插画，省流/2G 自动禁用', () => {
    const desktopPolicy = resolvePreloadPolicy(false);
    const constrainedPolicy = resolvePreloadPolicy(false, { saveData: true });
    const sparseRects = [
      { index: 0, top: -4000, bottom: -3200 },
      { index: 1, top: 9500, bottom: 10_300 },
      { index: 2, top: 18_000, bottom: 18_800 },
    ];

    expect(
      buildNovelIllustrationPreloadTargets({
        rects: sparseRects,
        viewportHeight: 900,
        direction: 1,
        policy: desktopPolicy,
      }),
    ).toEqual([{ index: 1, priority: 'low', shouldDecode: false }]);

    expect(
      buildNovelIllustrationPreloadTargets({
        rects: sparseRects,
        viewportHeight: 900,
        direction: 1,
        policy: constrainedPolicy,
      }),
    ).toEqual([]);
  });

  it('反向回滚时将上方窗口提升为 P1、下方紧邻降为 P2 并按距离就近排序', () => {
    const mobilePolicy = resolvePreloadPolicy(true);
    const targets = buildNovelIllustrationPreloadTargets({
      rects: [
        { index: 0, top: -2100, bottom: -1500 },
        { index: 1, top: -900, bottom: -300 },
        { index: 2, top: 100, bottom: 700 },
        { index: 3, top: 1050, bottom: 1650 },
        { index: 4, top: 2400, bottom: 3000 },
      ],
      viewportHeight: 800,
      direction: -1,
      policy: mobilePolicy,
    });

    // mobile: verticalAheadScreens=2.5 (2000px above 0), verticalBehindScreens=1 (800px below 800)
    expect(targets).toEqual([
      { index: 2, priority: 'high', shouldDecode: true },
      { index: 1, priority: 'auto', shouldDecode: true },
      { index: 0, priority: 'auto', shouldDecode: true },
      { index: 3, priority: 'low', shouldDecode: true },
    ]);
  });

  it('常规插画章全量挂载不回收，超长插画集仅保留锚点半径与可见/目标集合', () => {
    const mobilePolicy = resolvePreloadPolicy(true);

    const regular = computeNovelIllustrationMountedIndices({
      totalIllustrations: 12,
      anchorIndex: 2,
      visibleIndices: [2],
      preloadTargetIndices: [2, 3],
      policy: mobilePolicy,
    });
    expect(regular.size).toBe(12);

    const gallery = computeNovelIllustrationMountedIndices({
      totalIllustrations: 80,
      anchorIndex: 30,
      visibleIndices: [30],
      preloadTargetIndices: [30, 31, 45],
      policy: mobilePolicy,
    });
    expect(gallery.has(30)).toBe(true);
    expect(gallery.has(20)).toBe(true);
    expect(gallery.has(40)).toBe(true);
    expect(gallery.has(45)).toBe(true);
    expect(gallery.has(0)).toBe(false);
    expect(gallery.has(79)).toBe(false);
  });

  it('resolveNovelFrameCardStyle 精确锁定小图不拉伸、大图按屏占比上限收敛，老章兼容缺省尺寸', () => {
    expect(resolveNovelFrameCardStyle({ width: 320, height: 240, mobile: false })).toEqual({
      width: '100%',
      maxWidth: 'min(85%, 352px)',
    });
    expect(resolveNovelFrameCardStyle({ width: 320, height: 240, mobile: true })).toEqual({
      width: '100%',
      maxWidth: 'min(92%, 342px)',
    });
    expect(resolveNovelFrameCardStyle({ width: 1200, height: 1800, mobile: false })).toEqual({
      width: '100%',
      maxWidth: 'min(85%, 1232px)',
    });
    expect(resolveNovelFrameCardStyle({ mobile: false })).toEqual({
      width: '100%',
      maxWidth: '85%',
    });
    expect(resolveNovelFrameCardStyle({ mobile: true })).toEqual({
      width: '100%',
      maxWidth: '92%',
    });
  });

  it('resolveActiveNovelChapterIndex 按 0.35*vh 重心线与触底信号识别当前章节段', () => {
    const rects = [
      { chapterId: 10, top: -1800, bottom: 200 },
      { chapterId: 11, top: 200, bottom: 2600 },
    ];
    // anchorY = 0 + 800 * 0.35 = 280 -> 落入第 11 章
    expect(
      resolveActiveNovelChapterIndex({
        sectionRects: rects,
        viewportTop: 0,
        viewportHeight: 800,
        atScrollBottom: false,
        fallbackIndex: 0,
      }),
    ).toBe(1);

    // 移动端带 24px 顶栏：anchorY = 24 + 700 * 0.35 = 269 -> 落入第 10 章
    expect(
      resolveActiveNovelChapterIndex({
        sectionRects: [
          { chapterId: 10, top: -500, bottom: 320 },
          { chapterId: 11, top: 320, bottom: 2200 },
        ],
        viewportTop: 24,
        viewportHeight: 700,
        atScrollBottom: false,
        fallbackIndex: 1,
      }),
    ).toBe(0);

    expect(
      resolveActiveNovelChapterIndex({
        sectionRects: rects,
        viewportTop: 0,
        viewportHeight: 800,
        atScrollBottom: true,
        fallbackIndex: 0,
      }),
    ).toBe(1);
  });

  it('小说双向预加载按方向门控、距离/比例阈值触发且防短章 2 章窗口乒乓振荡', () => {
    const desktop = resolvePreloadPolicy(false);
    const constrained = resolvePreloadPolicy(false, { saveData: true });

    // 10000px 长章，800px 视口：剩余 3000px（3.75 屏 / 30%）不触发，剩余 1600px（2 屏）触发
    expect(
      shouldLoadNextNovelChapter({
        activeSegmentIndex: 0,
        loadedSegmentCount: 1,
        sectionTop: -6200,
        sectionBottom: 3800,
        viewportTop: 0,
        viewportHeight: 800,
        direction: 1,
        policy: desktop,
      }),
    ).toBe(false);
    expect(
      shouldLoadNextNovelChapter({
        activeSegmentIndex: 0,
        loadedSegmentCount: 1,
        sectionTop: -7600,
        sectionBottom: 2400,
        viewportTop: 0,
        viewportHeight: 800,
        direction: 1,
        policy: desktop,
      }),
    ).toBe(true);
    // 向上滚时不触发下一章
    expect(
      shouldLoadNextNovelChapter({
        activeSegmentIndex: 0,
        loadedSegmentCount: 1,
        sectionTop: -7600,
        sectionBottom: 2400,
        viewportTop: 0,
        viewportHeight: 800,
        direction: -1,
        policy: desktop,
      }),
    ).toBe(false);

    // 向上滚至章首 2 屏内触发上一章；常规网络长章位于顶部时静默预热上一章，短章与弱网不预热
    expect(
      shouldLoadPrevNovelChapter({
        activeSegmentIndex: 0,
        loadedSegmentCount: 1,
        sectionTop: -1200,
        sectionBottom: 8800,
        viewportTop: 0,
        viewportHeight: 800,
        direction: -1,
        policy: desktop,
      }),
    ).toBe(true);
    expect(
      shouldLoadPrevNovelChapter({
        activeSegmentIndex: 0,
        loadedSegmentCount: 1,
        sectionTop: 0,
        sectionBottom: 6000,
        viewportTop: 0,
        viewportHeight: 800,
        direction: 1,
        policy: desktop,
      }),
    ).toBe(true);
    expect(
      shouldLoadPrevNovelChapter({
        activeSegmentIndex: 0,
        loadedSegmentCount: 1,
        sectionTop: 0,
        sectionBottom: 1500,
        viewportTop: 0,
        viewportHeight: 800,
        direction: 1,
        policy: desktop,
      }),
    ).toBe(false);
    expect(
      shouldLoadPrevNovelChapter({
        activeSegmentIndex: 0,
        loadedSegmentCount: 1,
        sectionTop: 0,
        sectionBottom: 6000,
        viewportTop: 0,
        viewportHeight: 800,
        direction: 1,
        policy: constrained,
      }),
    ).toBe(false);
  });

  it('computeNovelSegmentWindowShift 准确计算小说 2 章滑动窗口的章节与插画偏移', () => {
    expect(
      computeNovelSegmentWindowShift(
        [
          { chapterId: 10, illustrationCount: 2 },
          { chapterId: 11, illustrationCount: 1 },
        ],
        [
          { chapterId: 11, illustrationCount: 1 },
          { chapterId: 12, illustrationCount: 3 },
        ],
      ),
    ).toEqual({
      removedFrontIllustrations: 2,
      addedFrontIllustrations: 0,
      removedBackIllustrations: 0,
      addedBackIllustrations: 3,
      removedFrontChapters: 1,
      addedFrontChapters: 0,
      removedBackChapters: 0,
      addedBackChapters: 1,
      illustrationDelta: -2,
      keptOldIllustrationEnd: 3,
    });
  });
});
