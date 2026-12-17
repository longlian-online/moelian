import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  buildDoublePagePreloadTargets,
  buildSinglePagePreloadTargets,
} from '~/lib/manga/discrete-window';
import {
  computeMedianAspectRatio,
  DEFAULT_MANGA_ASPECT_RATIO,
  resolvePreloadPolicy,
} from '~/lib/manga/preload-policy';
import { createMangaPreloadScheduler } from '~/lib/manga/preload-scheduler';
import type { OffscreenImageLoader } from '~/lib/manga/preload-scheduler';

interface DeferredLoad {
  url: string;
  priority: string;
  shouldDecode: boolean;
  resolve: (value: { width: number; height: number; decoded: boolean; retained?: unknown }) => void;
  reject: (reason?: unknown) => void;
  cancelled: boolean;
}

const noop = () => {};

const createControlledOffscreenLoader = () => {
  const started: Array<DeferredLoad> = [];
  const loader: OffscreenImageLoader = (url, options) => {
    let resolveFn: DeferredLoad['resolve'] = noop;
    let rejectFn: DeferredLoad['reject'] = noop;
    const record: DeferredLoad = {
      url,
      priority: options.priority,
      shouldDecode: options.shouldDecode,
      resolve: (value) => resolveFn(value),
      reject: (reason) => rejectFn(reason),
      cancelled: false,
    };
    const promise = new Promise<{
      width: number;
      height: number;
      decoded: boolean;
      retained?: unknown;
    }>((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });
    started.push(record);
    return {
      promise,
      cancel: () => {
        record.cancelled = true;
        rejectFn(new Error('cancelled'));
      },
    };
  };
  return { loader, started };
};

afterEach(() => {
  vi.useRealTimers();
});

describe('preload-policy 与 discrete-window', () => {
  it('按设备与网络条件给出三层独立容量策略，并支持中位数宽高比钳制', () => {
    const desktop = resolvePreloadPolicy(false, { effectiveType: '4g' });
    const mobile = resolvePreloadPolicy(true, { effectiveType: '4g' });
    const saveData = resolvePreloadPolicy(false, { saveData: true, effectiveType: '4g' });
    const slow2g = resolvePreloadPolicy(false, { effectiveType: 'slow-2g' });

    expect(desktop.concurrency).toBe(4);
    expect(desktop.verticalAheadScreens).toBe(3);
    expect(desktop.allowChapterPrefetch).toBe(true);

    expect(mobile.concurrency).toBe(3);
    expect(mobile.recycleThreshold).toBeLessThan(desktop.recycleThreshold);

    expect(saveData.concurrency).toBe(2);
    expect(saveData.allowChapterPrefetch).toBe(false);
    expect(slow2g).toEqual(saveData);

    expect(computeMedianAspectRatio([])).toBe(DEFAULT_MANGA_ASPECT_RATIO);
    expect(computeMedianAspectRatio([0.7, 0.8, 0.6])).toBe(0.7);
    expect(computeMedianAspectRatio([0.05])).toBe(0.2);
    expect(computeMedianAspectRatio([5])).toBe(2);
  });

  it('单页模式按翻页方向排程并仅对紧邻页开启预解码', () => {
    const policy = resolvePreloadPolicy(true);
    const forward = buildSinglePagePreloadTargets({
      currentIndex: 3,
      totalPages: 20,
      direction: 1,
      policy,
    });
    expect(forward.map((target) => target.index)).toEqual([3, 4, 5, 6, 7, 2]);
    expect(forward[0]).toEqual({ index: 3, priority: 'high', shouldDecode: true });
    expect(forward.filter((target) => target.shouldDecode).map((target) => target.index)).toEqual([
      3, 4, 5, 2,
    ]);

    const backward = buildSinglePagePreloadTargets({
      currentIndex: 3,
      totalPages: 20,
      direction: -1,
      policy,
    });
    expect(backward.map((target) => target.index)).toEqual([3, 2, 1, 0, 4]);
  });

  it('双页模式按跨页原子单元成对排程，并按顺翻/回翻首眼顺序排列', () => {
    const policy = resolvePreloadPolicy(false);
    const forward = buildDoublePagePreloadTargets({
      currentSpreadIndex: 1,
      totalPages: 12,
      direction: 1,
      policy,
    });
    // 当前跨页 [2, 3] -> 顺向 3 个跨页 [4,5], [6,7], [8,9] -> 逆向 1 个跨页 [0,1]
    expect(forward.map((target) => target.index)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 0, 1]);
    expect(forward.slice(0, 2).every((target) => target.priority === 'high')).toBe(true);
    expect(forward.filter((target) => target.shouldDecode).map((target) => target.index)).toEqual([
      2, 3, 4, 5, 0, 1,
    ]);

    const backward = buildDoublePagePreloadTargets({
      currentSpreadIndex: 2,
      totalPages: 12,
      direction: -1,
      policy,
    });
    expect(backward.slice(0, 4).map((target) => target.index)).toEqual([5, 4, 3, 2]);
  });
});

describe('createMangaPreloadScheduler', () => {
  const urls = Array.from({ length: 10 }, (_, index) => `https://cdn.example.com/${index}.webp`);

  it('严格受并发上限约束，并在跳页时剪枝过时队列让新目标页插队', async () => {
    const { loader, started } = createControlledOffscreenLoader();
    const scheduler = createMangaPreloadScheduler({
      urls,
      concurrency: 2,
      loadOffscreen: loader,
    });

    scheduler.setTargets([
      { index: 0, priority: 'high', shouldDecode: true },
      { index: 1, priority: 'auto', shouldDecode: true },
      { index: 2, priority: 'auto', shouldDecode: false },
      { index: 3, priority: 'auto', shouldDecode: false },
    ]);

    expect(started.map((item) => item.url)).toEqual([urls[0], urls[1]]);
    expect(scheduler.getStates()[2]?.status).toBe('queued');
    expect(scheduler.getStates()[3]?.status).toBe('queued');

    // 跳到第 8 页：未出发的 2、3 立刻退回 idle，等 0 完成腾出并发槽后优先加载 8
    scheduler.setTargets([
      { index: 8, priority: 'high', shouldDecode: true },
      { index: 9, priority: 'auto', shouldDecode: true },
    ]);
    expect(scheduler.getStates()[2]?.status).toBe('idle');
    expect(scheduler.getStates()[3]?.status).toBe('idle');
    expect(scheduler.getStates()[8]?.status).toBe('queued');

    started[0]?.resolve({ width: 1000, height: 1400, decoded: true, retained: { id: 0 } });
    await Promise.resolve();
    await Promise.resolve();

    expect(started.map((item) => item.url)).toEqual([urls[0], urls[1], urls[8]]);
    // 0 已不在目标窗口中，不保留离屏热缓存
    expect(scheduler.getWarmCacheSize()).toBe(0);

    started[2]?.resolve({ width: 1000, height: 1400, decoded: true, retained: { id: 8 } });
    await Promise.resolve();
    await Promise.resolve();
    expect(scheduler.getWarmCacheSize()).toBe(1);

    // 挂载到 DOM 后释放离屏热缓存引用
    scheduler.setMountedIndices(new Set([8]));
    expect(scheduler.getWarmCacheSize()).toBe(0);

    scheduler.dispose();
  });

  it('DOM 挂载页不触发离屏加载，卸载进行中任务释放并发槽并支持退避重试与手动重试', async () => {
    vi.useFakeTimers();
    const { loader, started } = createControlledOffscreenLoader();
    const loadedEvents: Array<{ index: number; width: number; height: number }> = [];

    const scheduler = createMangaPreloadScheduler({
      urls,
      concurrency: 1,
      retryDelaysMs: [500, 1000],
      loadOffscreen: loader,
      onPageLoaded: (index, dims) => loadedEvents.push({ index, ...dims }),
    });

    scheduler.setMountedIndices(new Set([0, 1]));
    scheduler.setTargets([
      { index: 0, priority: 'high', shouldDecode: true },
      { index: 1, priority: 'auto', shouldDecode: true },
    ]);

    // 0 已挂载，交由 DOM 驱动，不走 offscreen loader
    expect(started).toHaveLength(0);
    expect(scheduler.getStates()[0]?.status).toBe('loading');
    expect(scheduler.getStates()[1]?.status).toBe('queued');

    // 0 卸载中止后释放并发槽，且仍在窗口内会重新排队（此处先滑离 0 再取消）
    scheduler.setTargets([{ index: 1, priority: 'high', shouldDecode: true }]);
    scheduler.cancelInFlight(0);
    expect(scheduler.getStates()[0]?.status).toBe('idle');
    expect(scheduler.getStates()[1]?.status).toBe('loading');

    // 第 1 次失败 -> 500ms 退避重试
    scheduler.markError(1);
    expect(scheduler.getStates()[1]?.status).toBe('queued');
    expect(scheduler.getStates()[1]?.retryCount).toBe(1);

    await vi.advanceTimersByTimeAsync(500);
    expect(scheduler.getStates()[1]?.status).toBe('loading');

    // 第 2 次失败 -> 1000ms 退避重试
    scheduler.markError(1);
    expect(scheduler.getStates()[1]?.retryCount).toBe(2);
    await vi.advanceTimersByTimeAsync(1000);
    expect(scheduler.getStates()[1]?.status).toBe('loading');

    // 第 3 次失败 -> 耗尽自动重试，进入 error
    scheduler.markError(1);
    expect(scheduler.getStates()[1]?.status).toBe('error');

    // 手动重试 -> 立即高优重新加载并成功
    scheduler.retryPage(1);
    expect(scheduler.getStates()[1]?.status).toBe('loading');
    expect(scheduler.getStates()[1]?.priority).toBe('high');

    scheduler.markLoaded(1, { width: 1200, height: 1700, decoded: true });
    expect(scheduler.getStates()[1]?.status).toBe('ready');
    expect(loadedEvents).toEqual([{ index: 1, width: 1200, height: 1700 }]);

    scheduler.dispose();
  });
});
