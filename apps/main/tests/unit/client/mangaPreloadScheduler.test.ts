import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  buildCenteredMountedIndices,
  buildDoublePagePreloadTargets,
  buildSinglePagePreloadTargets,
} from '~/lib/manga/discrete-window';
import {
  computeMedianAspectRatio,
  DEFAULT_MANGA_ASPECT_RATIO,
  readBrowserNetworkHint,
  resolvePreloadPolicy,
  subscribeBrowserNetworkChange,
} from '~/lib/reader/preload-policy';
import { createImagePreloadScheduler, IDLE_IMAGE_LOAD_ENTRY } from '~/lib/reader/preload-scheduler';
import type { ImageLoader, ImageLoadResult } from '~/lib/reader/preload-scheduler';

interface DeferredLoad {
  url: string;
  priority: string;
  shouldDecode: boolean;
  resolve: (value: ImageLoadResult) => void;
  reject: (reason?: unknown) => void;
  cancelled: boolean;
}

const noop = () => {};

const createControlledImageLoader = () => {
  const started: Array<DeferredLoad> = [];
  const loader: ImageLoader = (url, options) => {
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
    const promise = new Promise<ImageLoadResult>((resolve, reject) => {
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
  vi.unstubAllGlobals();
});

describe('preload-policy 与 discrete-window', () => {
  it('按设备与网络条件返回三档静态策略，并正确钳制中位数宽高比', () => {
    const desktop = resolvePreloadPolicy(false, { effectiveType: '4g' });
    const mobile = resolvePreloadPolicy(true, { effectiveType: '4g' });
    const cellular3g = resolvePreloadPolicy(false, { effectiveType: '3g' });
    const saveData = resolvePreloadPolicy(false, { saveData: true, effectiveType: '4g' });
    const slow2g = resolvePreloadPolicy(false, { effectiveType: 'slow-2g' });

    expect(desktop.concurrency).toBe(4);
    expect(desktop.verticalAheadScreens).toBe(3);
    expect(desktop.allowChapterPrefetch).toBe(true);

    expect(mobile.concurrency).toBe(3);
    expect(mobile.recycleThreshold).toBeLessThan(desktop.recycleThreshold);
    expect(cellular3g).toBe(mobile);

    expect(saveData.concurrency).toBe(2);
    expect(saveData.allowChapterPrefetch).toBe(false);
    expect(slow2g).toBe(saveData);

    expect(computeMedianAspectRatio([])).toBe(DEFAULT_MANGA_ASPECT_RATIO);
    expect(computeMedianAspectRatio([0.7, 0.8, 0.6])).toBe(0.7);
    expect(computeMedianAspectRatio([0.05])).toBe(0.2);
    expect(computeMedianAspectRatio([5])).toBe(2);
  });

  it('无类型断言安全读取并订阅浏览器网络状态变化', () => {
    const listeners = new Set<() => void>();
    vi.stubGlobal('navigator', {
      connection: {
        saveData: true,
        effectiveType: '2g',
        addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
        removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
      },
    });

    expect(readBrowserNetworkHint()).toEqual({ saveData: true, effectiveType: '2g' });

    const onChange = vi.fn<() => void>();
    const unsubscribe = subscribeBrowserNetworkChange(onChange);
    for (const listener of listeners) listener();
    expect(onChange).toHaveBeenCalledTimes(1);

    unsubscribe();
    expect(listeners.size).toBe(0);
  });

  it('单页模式按翻页方向排程并构建居中 ±1 挂载窗口', () => {
    expect([...buildCenteredMountedIndices(0, 5)]).toEqual([0, 1]);
    expect([...buildCenteredMountedIndices(2, 5)]).toEqual([1, 2, 3]);
    expect([...buildCenteredMountedIndices(0, 0)]).toEqual([]);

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

  it('双页模式按跨页原子单元成对排程，并按顺翻与回翻首眼顺序排列', () => {
    const policy = resolvePreloadPolicy(false);
    const forward = buildDoublePagePreloadTargets({
      currentSpreadIndex: 1,
      totalPages: 12,
      direction: 1,
      policy,
    });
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

describe('createImagePreloadScheduler', () => {
  const urls = Array.from({ length: 10 }, (_, index) => `https://cdn.example.com/${index}.webp`);

  it('跳页时立即取消离窗在途请求并让新目标页独占并发槽', async () => {
    const { loader, started } = createControlledImageLoader();
    const scheduler = createImagePreloadScheduler({
      urls,
      concurrency: 2,
      loadImage: loader,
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

    scheduler.setTargets([
      { index: 8, priority: 'high', shouldDecode: true },
      { index: 9, priority: 'auto', shouldDecode: true },
    ]);

    expect(started[0]?.cancelled).toBe(true);
    expect(started[1]?.cancelled).toBe(true);
    expect(scheduler.getStates()[0]).toEqual(IDLE_IMAGE_LOAD_ENTRY);
    expect(scheduler.getStates()[2]?.status).toBe('idle');
    expect(started.map((item) => item.url)).toEqual([urls[0], urls[1], urls[8], urls[9]]);

    const fakeEl = { id: 8 } as unknown as HTMLImageElement;
    started[2]?.resolve({ width: 1000, height: 1400, decoded: true, element: fakeEl });
    await Promise.resolve();
    await Promise.resolve();

    expect(scheduler.getStates()[8]?.status).toBe('ready');
    expect(scheduler.getImageElement(8)).toBe(fakeEl);

    scheduler.setMountedIndices(new Set([8]));
    scheduler.setTargets([{ index: 5, priority: 'high', shouldDecode: true }]);
    expect(scheduler.getImageElement(8)).toBe(fakeEl);

    scheduler.setMountedIndices(new Set([5]));
    expect(scheduler.getImageElement(8)).toBeUndefined();
    expect(scheduler.getStates()[8]?.status).toBe('idle');

    scheduler.dispose();
  });

  it('暂停期间停止派发新任务，恢复后按最新目标立即派发', async () => {
    const { loader, started } = createControlledImageLoader();
    const scheduler = createImagePreloadScheduler({
      urls,
      concurrency: 1,
      loadImage: loader,
    });

    scheduler.setTargets([
      { index: 0, priority: 'high', shouldDecode: true },
      { index: 1, priority: 'auto', shouldDecode: true },
    ]);
    expect(started).toHaveLength(1);

    scheduler.setPaused(true);
    started[0]?.resolve({ width: 800, height: 1200, decoded: true });
    await Promise.resolve();
    await Promise.resolve();

    expect(started).toHaveLength(1);
    expect(scheduler.getStates()[1]?.status).toBe('queued');

    scheduler.setTargets([{ index: 6, priority: 'high', shouldDecode: true }]);
    expect(started).toHaveLength(1);

    scheduler.setPaused(false);
    expect(started.map((item) => item.url)).toEqual([urls[0], urls[6]]);

    scheduler.dispose();
  });

  it('已下载未解码页进入解码窗口时触发稳态延迟补解码', async () => {
    const { loader, started } = createControlledImageLoader();
    const decodeSpy = vi.fn<() => Promise<void>>(async () => undefined);
    const scheduler = createImagePreloadScheduler({
      urls,
      concurrency: 2,
      loadImage: loader,
    });

    scheduler.setTargets([{ index: 3, priority: 'auto', shouldDecode: false }]);
    started[0]?.resolve({
      width: 1000,
      height: 1500,
      decoded: false,
      decode: decodeSpy,
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(scheduler.getStates()[3]?.status).toBe('ready');
    expect(scheduler.getStates()[3]?.decoded).toBe(false);
    expect(decodeSpy).not.toHaveBeenCalled();

    scheduler.setTargets([{ index: 3, priority: 'high', shouldDecode: true }]);
    await Promise.resolve();
    await Promise.resolve();

    expect(decodeSpy).toHaveBeenCalledTimes(1);
    expect(scheduler.getStates()[3]?.decoded).toBe(true);

    scheduler.dispose();
  });

  it('支持退避自动重试与手动高优抢占重试，加载完成后通知尺寸回调', async () => {
    vi.useFakeTimers();
    const { loader, started } = createControlledImageLoader();
    const loadedEvents: Array<{ index: number; width: number; height: number }> = [];

    const scheduler = createImagePreloadScheduler({
      urls,
      concurrency: 1,
      retryDelaysMs: [500, 1000],
      loadImage: loader,
      onPageLoaded: (index, dims) => loadedEvents.push({ index, ...dims }),
    });

    scheduler.setTargets([
      { index: 1, priority: 'high', shouldDecode: true },
      { index: 2, priority: 'auto', shouldDecode: false },
    ]);
    expect(started[0]?.url).toBe(urls[1]);

    started[0]?.reject(new Error('network error'));
    await Promise.resolve();
    await Promise.resolve();
    expect(scheduler.getStates()[1]?.status).toBe('queued');
    expect(scheduler.getStates()[1]?.retryCount).toBe(1);
    expect(started[1]?.url).toBe(urls[2]);

    await vi.advanceTimersByTimeAsync(500);
    expect(started[1]?.cancelled).toBe(true);
    expect(started[2]?.url).toBe(urls[1]);

    started[2]?.reject(new Error('network error'));
    await Promise.resolve();
    await Promise.resolve();
    expect(scheduler.getStates()[1]?.retryCount).toBe(2);

    await vi.advanceTimersByTimeAsync(1000);
    const retryAttempt = started.at(-1);
    expect(retryAttempt?.url).toBe(urls[1]);
    retryAttempt?.reject(new Error('network error'));
    await Promise.resolve();
    await Promise.resolve();
    expect(scheduler.getStates()[1]?.status).toBe('error');

    scheduler.retryPage(1);
    const manualAttempt = started.at(-1);
    expect(manualAttempt?.url).toBe(urls[1]);
    expect(scheduler.getStates()[1]?.status).toBe('loading');
    expect(scheduler.getStates()[1]?.priority).toBe('high');

    manualAttempt?.resolve({ width: 1200, height: 1700, decoded: true, fromCache: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(scheduler.getStates()[1]?.status).toBe('ready');
    expect(scheduler.getStates()[1]?.instant).toBe(true);
    expect(loadedEvents).toEqual([{ index: 1, width: 1200, height: 1700 }]);

    scheduler.dispose();
  });

  it('updateUrls 原位刷新签名链接时不重下已就绪页，并立刻用新签名补载失败/退避页', async () => {
    vi.useFakeTimers();
    const { loader, started } = createControlledImageLoader();
    const failureIndices: Array<number> = [];
    const oldUrls = [
      'https://storage.example.com/1.webp?token=old1&t=100',
      'https://storage.example.com/2.webp?token=old2&t=100',
      'https://storage.example.com/3.webp?token=old3&t=100',
    ];
    const freshUrls = [
      'https://storage.example.com/1.webp?token=new1&t=200',
      'https://storage.example.com/2.webp?token=new2&t=200',
      'https://storage.example.com/3.webp?token=new3&t=200',
    ];

    const scheduler = createImagePreloadScheduler({
      urls: oldUrls,
      concurrency: 2,
      retryDelaysMs: [500],
      loadImage: loader,
      onLoadFailure: (index) => failureIndices.push(index),
    });

    const readyEl = { id: 'ready-0' } as unknown as HTMLImageElement;
    scheduler.setMountedIndices(new Set([0, 1]));
    scheduler.setTargets([
      { index: 0, priority: 'high', shouldDecode: true },
      { index: 1, priority: 'high', shouldDecode: true },
    ]);

    started[0]?.resolve({ width: 800, height: 1200, decoded: true, element: readyEl });
    started[1]?.reject(new Error('403 expired'));
    await Promise.resolve();
    await Promise.resolve();

    expect(scheduler.getStates()[0]?.status).toBe('ready');
    expect(scheduler.getImageElement(0)).toBe(readyEl);
    expect(scheduler.getStates()[1]?.status).toBe('queued');
    expect(failureIndices).toEqual([1]);

    scheduler.updateUrls(freshUrls);

    // 已就绪的第 0 页完全保活且未重复发请求；第 1 页立刻跳过退避用新签名重发
    expect(scheduler.getStates()[0]?.status).toBe('ready');
    expect(scheduler.getImageElement(0)).toBe(readyEl);
    expect(started).toHaveLength(3);
    expect(started[2]?.url).toBe(freshUrls[1]);

    started[2]?.resolve({ width: 800, height: 1200, decoded: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(scheduler.getStates()[1]?.status).toBe('ready');

    scheduler.dispose();
  });

  it('appendUrls 追加下一章图片时完整保留前章已就绪资产且不重复发请求', async () => {
    const { loader, started } = createControlledImageLoader();
    const scheduler = createImagePreloadScheduler({
      urls: ['https://cdn.example.com/ch1/1.webp', 'https://cdn.example.com/ch1/2.webp'],
      concurrency: 2,
      loadImage: loader,
    });

    const readyEl = { id: 'ch1-p1' } as unknown as HTMLImageElement;
    scheduler.setMountedIndices(new Set([0, 1]));
    scheduler.setTargets([
      { index: 0, priority: 'high', shouldDecode: true },
      { index: 1, priority: 'auto', shouldDecode: true },
    ]);
    started[0]?.resolve({ width: 800, height: 1200, decoded: true, element: readyEl });
    started[1]?.resolve({ width: 800, height: 1200, decoded: true });
    await Promise.resolve();
    await Promise.resolve();

    scheduler.appendUrls(['https://cdn.example.com/ch2/1.webp']);
    expect(scheduler.getStates()).toHaveLength(3);
    expect(scheduler.getStates()[0]?.status).toBe('ready');
    expect(scheduler.getImageElement(0)).toBe(readyEl);
    expect(scheduler.getStates()[2]?.status).toBe('idle');

    scheduler.setMountedIndices(new Set([0, 1, 2]));
    scheduler.setTargets([
      { index: 1, priority: 'high', shouldDecode: true },
      { index: 2, priority: 'auto', shouldDecode: true },
    ]);
    expect(started).toHaveLength(3);
    expect(started[2]?.url).toBe('https://cdn.example.com/ch2/1.webp');

    started[2]?.resolve({ width: 800, height: 1200, decoded: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(scheduler.getStates()[2]?.status).toBe('ready');

    scheduler.dispose();
  });

  it('prependUrls 前插上一章时平移已就绪资产与在途请求索引，不丢失也不错位', async () => {
    const { loader, started } = createControlledImageLoader();
    const loadedIndices: Array<number> = [];
    const scheduler = createImagePreloadScheduler({
      urls: ['https://cdn.example.com/ch2/1.webp', 'https://cdn.example.com/ch2/2.webp'],
      concurrency: 2,
      loadImage: loader,
      onPageLoaded: (index) => loadedIndices.push(index),
    });

    const readyEl = { id: 'ch2-p1' } as unknown as HTMLImageElement;
    const inflightEl = { id: 'ch2-p2' } as unknown as HTMLImageElement;
    scheduler.setMountedIndices(new Set([0, 1]));
    scheduler.setTargets([
      { index: 0, priority: 'high', shouldDecode: true },
      { index: 1, priority: 'auto', shouldDecode: true },
    ]);
    // 第 1 页已就绪，第 2 页仍在加载中
    started[0]?.resolve({ width: 800, height: 1200, decoded: true, element: readyEl });
    await Promise.resolve();
    await Promise.resolve();
    expect(loadedIndices).toEqual([0]);

    // 前插上一章的 2 页，原索引 0/1 平移至 2/3
    scheduler.prependUrls([
      'https://cdn.example.com/ch1/1.webp',
      'https://cdn.example.com/ch1/2.webp',
    ]);
    expect(scheduler.getStates()).toHaveLength(4);
    expect(scheduler.getStates()[2]?.status).toBe('ready');
    expect(scheduler.getImageElement(2)).toBe(readyEl);
    expect(scheduler.getStates()[3]?.status).toBe('loading');

    // 原在途请求完成后准确落到平移后的索引 3
    started[1]?.resolve({ width: 800, height: 1200, decoded: true, element: inflightEl });
    await Promise.resolve();
    await Promise.resolve();
    expect(scheduler.getStates()[3]?.status).toBe('ready');
    expect(scheduler.getImageElement(3)).toBe(inflightEl);
    expect(loadedIndices).toEqual([0, 3]);

    // 随后即可直接调度前插章节的末页（索引 1）
    scheduler.setMountedIndices(new Set([1, 2, 3]));
    scheduler.setTargets([
      { index: 2, priority: 'high', shouldDecode: true },
      { index: 1, priority: 'auto', shouldDecode: true },
    ]);
    expect(started).toHaveLength(3);
    expect(started[2]?.url).toBe('https://cdn.example.com/ch1/2.webp');

    scheduler.dispose();
  });

  it('spliceWindow 在 2 章滑动窗口向前/向后裁剪时释放离窗章节并保活保留章节', async () => {
    const { loader, started } = createControlledImageLoader();
    const scheduler = createImagePreloadScheduler({
      urls: [
        'https://cdn.example.com/ch1/1.webp',
        'https://cdn.example.com/ch2/1.webp',
        'https://cdn.example.com/ch2/2.webp',
      ],
      concurrency: 3,
      loadImage: loader,
    });

    const ch1El = { id: 'ch1-p1' } as unknown as HTMLImageElement;
    const ch2El = { id: 'ch2-p1' } as unknown as HTMLImageElement;
    scheduler.setMountedIndices(new Set([0, 1, 2]));
    scheduler.setTargets([
      { index: 0, priority: 'low', shouldDecode: true },
      { index: 1, priority: 'high', shouldDecode: true },
      { index: 2, priority: 'auto', shouldDecode: true },
    ]);
    started[0]?.resolve({ width: 800, height: 1200, decoded: true, element: ch1El });
    started[1]?.resolve({ width: 800, height: 1200, decoded: true, element: ch2El });
    await Promise.resolve();
    await Promise.resolve();

    // 向前滑动：[ch1(1), ch2(2)] -> [ch2(2), ch3(1)]：释放 ch1，ch2 的索引 1/2 平移至 0/1
    scheduler.spliceWindow({
      removeFront: 1,
      appendUrls: ['https://cdn.example.com/ch3/1.webp'],
    });
    expect(scheduler.getStates()).toHaveLength(3);
    expect(scheduler.getStates()[0]?.status).toBe('ready');
    expect(scheduler.getImageElement(0)).toBe(ch2El);
    expect(scheduler.getStates()[1]?.status).toBe('loading');
    expect(scheduler.getStates()[2]?.status).toBe('idle');

    // ch2 原在途请求完成后正确落至新索引 1
    started[2]?.resolve({ width: 800, height: 1200, decoded: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(scheduler.getStates()[1]?.status).toBe('ready');

    // 向后滑动：[ch2(2), ch3(1)] -> [ch1(1), ch2(2)]：前插 ch1 并释放 ch3，ch2 平移回索引 1/2
    scheduler.spliceWindow({
      removeBack: 1,
      prependUrls: ['https://cdn.example.com/ch1/1.webp'],
    });
    expect(scheduler.getStates()).toHaveLength(3);
    expect(scheduler.getStates()[0]?.status).toBe('idle');
    expect(scheduler.getStates()[1]?.status).toBe('ready');
    expect(scheduler.getImageElement(1)).toBe(ch2El);
    expect(scheduler.getStates()[2]?.status).toBe('ready');

    scheduler.dispose();
  });
});
