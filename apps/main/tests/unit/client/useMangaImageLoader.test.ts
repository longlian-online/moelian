// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Ref } from 'vue';
import { computed, createApp, defineComponent, h, nextTick, ref } from 'vue';

import type { PublicChapterContent } from '@moelian/contracts/public';
import { useDiscreteMangaReader } from '~/composables/useDiscreteMangaReader';
import { useChapterUrlRefresh, useReaderImageLoader } from '~/composables/useReaderImageLoader';
import { useReaderPreloadPolicy } from '~/composables/useReaderPreloadPolicy';
import { buildSinglePagePreloadTargets } from '~/lib/manga/discrete-window';
import { IDLE_IMAGE_LOAD_ENTRY } from '~/lib/reader/preload-scheduler';

const deviceState = vi.hoisted(() => ({
  isMobile: null as Ref<boolean> | null,
}));

vi.mock('#app/composables/state', () => ({
  useState: () => {
    deviceState.isMobile ??= ref(false);
    return deviceState.isMobile;
  },
}));

class FakeImage {
  static instances: Array<FakeImage> = [];

  decoding = '';
  fetchPriority = '';
  naturalWidth = 0;
  naturalHeight = 0;
  complete = false;
  private currentSrc = '';
  private listeners = new Map<string, Set<() => void>>();

  constructor() {
    FakeImage.instances.push(this);
  }

  get src(): string {
    return this.currentSrc;
  }

  set src(value: string) {
    this.currentSrc = value;
  }

  addEventListener(type: string, listener: () => void, options?: { signal?: AbortSignal }) {
    if (options?.signal?.aborted) return;
    let bucket = this.listeners.get(type);
    if (!bucket) {
      bucket = new Set();
      this.listeners.set(type, bucket);
    }
    bucket.add(listener);
    options?.signal?.addEventListener('abort', () => bucket.delete(listener), { once: true });
  }

  decode(): Promise<void> {
    return Promise.resolve();
  }

  succeed(width = 1000, height = 1400) {
    this.naturalWidth = width;
    this.naturalHeight = height;
    this.complete = true;
    const bucket = this.listeners.get('load');
    if (!bucket) return;
    this.listeners.delete('load');
    for (const listener of bucket) {
      listener();
    }
  }

  fail() {
    const bucket = this.listeners.get('error');
    if (!bucket) return;
    this.listeners.delete('error');
    for (const listener of bucket) {
      listener();
    }
  }
}

const makeRefreshChapterContent = (id: number): PublicChapterContent => ({
  chapterId: id,
  contentType: 'Manga',
  pageCount: 1,
  wordCount: null,
  work: { id: 1, title: '测试', author: '作者', serialStatus: 'Serializing' },
  manga: { urls: [`https://cdn/${id}.webp`], pages: [{ url: `https://cdn/${id}.webp` }] },
  chapters: [],
});

let dispose: (() => void) | undefined;

const mountComposable = <T>(setup: () => T): T => {
  let result!: T;
  const host = document.createElement('div');
  document.body.append(host);
  const app = createApp(
    defineComponent({
      setup() {
        result = setup();
        return () => h('div');
      },
    }),
  );
  app.mount(host);
  dispose = () => {
    app.unmount();
    host.remove();
  };
  return result;
};

beforeEach(() => {
  FakeImage.instances = [];
  deviceState.isMobile = ref(false);
  vi.stubGlobal('Image', FakeImage);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useReaderPreloadPolicy & useReaderImageLoader & useDiscreteMangaReader', () => {
  it('响应式跟踪网络切档并在卸载时解绑监听', async () => {
    const listeners = new Set<() => void>();
    const connection = {
      saveData: false,
      effectiveType: '2g',
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    };
    vi.stubGlobal('navigator', { connection });

    const policy = mountComposable(() => useReaderPreloadPolicy());
    expect(policy.value.concurrency).toBe(2);
    expect(policy.value.allowChapterPrefetch).toBe(false);

    connection.effectiveType = '4g';
    for (const listener of listeners) listener();
    await nextTick();

    expect(policy.value.concurrency).toBe(4);
    expect(policy.value.allowChapterPrefetch).toBe(true);

    dispose?.();
    dispose = undefined;
    expect(listeners.size).toBe(0);
  });

  it('章节页表切换时重建调度器，默认返回单一真源初始态', async () => {
    const pages = ref([
      { url: 'https://cdn.example.com/1.webp' },
      { url: 'https://cdn.example.com/2.webp' },
    ]);
    const loader = mountComposable(() => useReaderImageLoader(pages));

    expect(loader.getPageState(99)).toBe(IDLE_IMAGE_LOAD_ENTRY);

    loader.setTargets([{ index: 0, priority: 'high', shouldDecode: true }]);
    expect(FakeImage.instances).toHaveLength(1);
    expect(FakeImage.instances[0]?.src).toBe('https://cdn.example.com/1.webp');

    pages.value = [{ url: 'https://cdn.example.com/next-1.webp' }];
    await nextTick();

    expect(FakeImage.instances[0]?.src).toBe('');
    expect(FakeImage.instances).toHaveLength(2);
    expect(FakeImage.instances[1]?.src).toBe('https://cdn.example.com/next-1.webp');
  });

  it('横屏滑块拖动期间暂停调度且不泄露并发槽，向回拖至首页松手后按顺向重新前瞻', async () => {
    vi.stubGlobal('navigator', {
      connection: {
        saveData: true,
        effectiveType: '2g',
        addEventListener: () => {},
        removeEventListener: () => {},
      },
    });
    const pages = ref(
      Array.from({ length: 12 }, (_, index) => ({
        url: `https://cdn.example.com/${index}.webp`,
      })),
    );
    const totalUnits = computed(() => pages.value.length);
    const reportedPages: Array<number> = [];

    const reader = mountComposable(() =>
      useDiscreteMangaReader({
        pages,
        totalUnits,
        resolveInitialUnit: () => 9,
        buildTargets: ({ currentUnit, direction, policy }) =>
          buildSinglePagePreloadTargets({
            currentIndex: currentUnit,
            totalPages: totalUnits.value,
            direction,
            policy,
          }),
        onUnitChange: (pageIndex) => reportedPages.push(pageIndex),
      }),
    );

    expect(reader.currentUnit.value).toBe(9);
    expect(reportedPages).toEqual([]);
    expect(FakeImage.instances.map((img) => img.src)).toEqual([
      'https://cdn.example.com/9.webp',
      'https://cdn.example.com/10.webp',
    ]);

    reader.onSliderStart();
    reader.onSliderUpdate(5);
    reader.onSliderUpdate(1);
    await nextTick();

    expect(reader.currentUnit.value).toBe(9);
    expect(reader.sliderValue.value).toBe(1);
    expect(FakeImage.instances).toHaveLength(2);

    reader.onSliderEnd(1);
    await nextTick();

    expect(reader.currentUnit.value).toBe(0);
    expect(reportedPages.at(-1)).toBe(0);
    expect(FakeImage.instances[0]?.src).toBe('');
    expect(FakeImage.instances[1]?.src).toBe('');
    expect(FakeImage.instances.slice(2).map((img) => img.src)).toEqual([
      'https://cdn.example.com/0.webp',
      'https://cdn.example.com/1.webp',
    ]);
    expect(reader.loader.getPageState(2).status).toBe('queued');

    FakeImage.instances[2]?.succeed();
    await vi.waitFor(() => {
      expect(reader.loader.getPageState(0).status).toBe('ready');
    });
    expect(FakeImage.instances.at(-1)?.src).toBe('https://cdn.example.com/2.webp');
  });

  it('同章重复插画 URL 按出现序号独立建槽，不互相抢占活 HTMLImageElement', async () => {
    const repeatedIllustrations = ref([
      { url: 'https://cdn.example.com/repeated.webp' },
      { url: 'https://cdn.example.com/repeated.webp' },
    ]);
    const loader = mountComposable(() => useReaderImageLoader(repeatedIllustrations));
    loader.setMountedIndices(new Set([0, 1]));
    loader.setTargets([
      { index: 0, priority: 'high', shouldDecode: true },
      { index: 1, priority: 'auto', shouldDecode: true },
    ]);

    expect(FakeImage.instances).toHaveLength(2);
    FakeImage.instances[0]?.succeed(800, 1200);
    FakeImage.instances[1]?.succeed(800, 1200);

    await vi.waitFor(() => {
      expect(loader.getPageState(0).status).toBe('ready');
      expect(loader.getPageState(1).status).toBe('ready');
    });

    const firstEl = loader.getImageElement(0);
    const secondEl = loader.getImageElement(1);
    expect(firstEl).toBeDefined();
    expect(secondEl).toBeDefined();
    expect(firstEl).not.toBe(secondEl);
  });

  it('跨签名窗口仅 token/t 变化时不重建调度器，过期失败触发单飞续签并原位补载', async () => {
    const pages = ref([
      {
        url: 'https://storage.moelian.longlian.online/ExtractManga/w1/000001.webp?token=old1&t=100',
      },
      {
        url: 'https://storage.moelian.longlian.online/ExtractManga/w1/000002.webp?token=old2&t=100',
      },
    ]);
    const refreshSpy = vi.fn<() => Promise<void>>(async () => {
      pages.value = [
        {
          url: 'https://storage.moelian.longlian.online/ExtractManga/w1/000001.webp?token=new1&t=200',
        },
        {
          url: 'https://storage.moelian.longlian.online/ExtractManga/w1/000002.webp?token=new2&t=200',
        },
      ];
    });

    const loader = mountComposable(() =>
      useReaderImageLoader(pages, { onRefreshExpiredUrls: refreshSpy }),
    );
    loader.setMountedIndices(new Set([0, 1]));
    loader.setTargets([
      { index: 0, priority: 'high', shouldDecode: true },
      { index: 1, priority: 'high', shouldDecode: true },
    ]);

    expect(FakeImage.instances).toHaveLength(2);
    FakeImage.instances[0]?.succeed(1000, 1400);
    await vi.waitFor(() => {
      expect(loader.getPageState(0).status).toBe('ready');
    });
    const stableFirstEl = loader.getImageElement(0);

    // 第 2 页模拟隔夜 403 失败 → 触发续签 → 原位切新签名重发，同时第 1 页不重建
    FakeImage.instances[1]?.fail();
    await vi.waitFor(() => {
      expect(refreshSpy).toHaveBeenCalledTimes(1);
      expect(FakeImage.instances).toHaveLength(3);
    });
    expect(loader.getImageElement(0)).toBe(stableFirstEl);
    expect(FakeImage.instances[2]?.src).toBe(
      'https://storage.moelian.longlian.online/ExtractManga/w1/000002.webp?token=new2&t=200',
    );

    FakeImage.instances[2]?.succeed(1000, 1400);
    await vi.waitFor(() => {
      expect(loader.getPageState(1).status).toBe('ready');
    });
  });

  it('useChapterUrlRefresh 保证并发单飞、冷却防风暴、手动强制续签与切章竞态防护', async () => {
    let clock = 10_000;
    const chapterId = ref(101);
    const refreshedPayloads: Array<PublicChapterContent> = [];
    let resolvePending: ((value: PublicChapterContent) => void) | undefined;
    const fetchFresh = vi.fn<(id: number) => Promise<PublicChapterContent>>(
      () =>
        new Promise((resolve) => {
          resolvePending = resolve;
        }),
    );

    const refresh = mountComposable(() =>
      useChapterUrlRefresh({
        chapterId,
        enabled: true,
        cooldownMs: 15_000,
        now: () => clock,
        fetchFresh,
        onRefreshed: (content) => refreshedPayloads.push(content),
      }),
    );

    // 并发调用合并为单飞
    const p1 = refresh();
    const p2 = refresh();
    expect(fetchFresh).toHaveBeenCalledTimes(1);
    resolvePending?.(makeRefreshChapterContent(101));
    await Promise.all([p1, p2]);
    expect(refreshedPayloads).toHaveLength(1);

    // 冷却期内自动触发静默跳过，手动 force 可突破冷却
    clock += 5_000;
    await refresh();
    expect(fetchFresh).toHaveBeenCalledTimes(1);

    const forced = refresh({ force: true });
    expect(fetchFresh).toHaveBeenCalledTimes(2);
    // 响应返回前已切到新章 102，丢弃旧章 101 回写
    chapterId.value = 102;
    await nextTick();
    resolvePending?.(makeRefreshChapterContent(101));
    await forced;
    expect(refreshedPayloads).toHaveLength(1);
  });

  it('useChapterUrlRefresh 失败仅进入短退避窗不锁死 15 秒，且跨章不复用旧章 inFlight', async () => {
    let clock = 10_000;
    const chapterId = ref(201);
    const refreshedIds: Array<number> = [];
    const resolvers = new Map<
      number,
      { resolve: (v: PublicChapterContent) => void; reject: (e: Error) => void }
    >();
    const fetchFresh = vi.fn<(id: number) => Promise<PublicChapterContent>>(
      (id) =>
        new Promise((resolve, reject) => {
          resolvers.set(id, { resolve, reject });
        }),
    );

    const refresh = mountComposable(() =>
      useChapterUrlRefresh({
        chapterId,
        enabled: true,
        cooldownMs: 15_000,
        errorBackoffMs: 2_000,
        now: () => clock,
        fetchFresh,
        onRefreshed: (content) => refreshedIds.push(content.chapterId),
      }),
    );

    // 首次自动续签失败 → 2 秒内防瞬断风暴，满 2 秒即可再次自动续签（不锁死 15 秒）
    const failedRun = refresh();
    expect(fetchFresh).toHaveBeenCalledTimes(1);
    resolvers.get(201)?.reject(new Error('offline'));
    await failedRun;

    clock += 500;
    await refresh();
    expect(fetchFresh).toHaveBeenCalledTimes(1);

    clock += 1_500;
    const recoveredRun = refresh();
    expect(fetchFresh).toHaveBeenCalledTimes(2);
    resolvers.get(201)?.resolve(makeRefreshChapterContent(201));
    await recoveredRun;
    expect(refreshedIds).toEqual([201]);

    // 成功后升级为 15 秒完整冷却
    clock += 5_000;
    await refresh();
    expect(fetchFresh).toHaveBeenCalledTimes(2);

    // 201 强制续签在途时切到 202，新章应立即发起独立续签，不被旧章 inFlight 吞掉
    const slowOldChapter = refresh({ force: true });
    expect(fetchFresh).toHaveBeenCalledTimes(3);
    chapterId.value = 202;
    await nextTick();

    const newChapterRun = refresh();
    expect(fetchFresh).toHaveBeenCalledTimes(4);
    expect(fetchFresh).toHaveBeenLastCalledWith(202);

    // 旧章先返回被丢弃，且不破坏新章 inFlight；新章后返回正常回写
    resolvers.get(201)?.resolve(makeRefreshChapterContent(201));
    await slowOldChapter;
    expect(refreshedIds).toEqual([201]);

    resolvers.get(202)?.resolve(makeRefreshChapterContent(202));
    await newChapterRun;
    expect(refreshedIds).toEqual([201, 202]);
  });

  it('retryPage 先完成强制续签再按需重试，避免拿过期旧 URL 先打一发必败请求', async () => {
    const pages = ref([
      {
        url: 'https://storage.moelian.longlian.online/ExtractManga/w1/000001.webp?token=old1&t=100',
      },
    ]);
    let resolveRefresh: (() => void) | undefined;
    let shouldRotateUrl = true;
    const refreshSpy = vi.fn<() => Promise<void>>(
      () =>
        new Promise((resolve) => {
          resolveRefresh = () => {
            if (shouldRotateUrl) {
              pages.value = [
                {
                  url: 'https://storage.moelian.longlian.online/ExtractManga/w1/000001.webp?token=new1&t=200',
                },
              ];
            }
            resolve();
          };
        }),
    );

    const loader = mountComposable(() =>
      useReaderImageLoader(pages, { onRefreshExpiredUrls: refreshSpy }),
    );
    loader.setMountedIndices(new Set([0]));
    loader.setTargets([{ index: 0, priority: 'high', shouldDecode: true }]);

    // 首次加载触发失败并进入 error（模拟 3 次重试耗尽前或直接触发失败后手动重试）
    vi.useFakeTimers();
    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        FakeImage.instances.at(-1)?.fail();
        if (attempt === 0) {
          // 忽略自动失败触发的第一次续签（让其保持旧 URL 以进入 error 状态）
          shouldRotateUrl = false;
          resolveRefresh?.();
          await Promise.resolve();
        }
        await vi.advanceTimersByTimeAsync(2_000);
      }
      expect(loader.getPageState(0).status).toBe('error');

      const countBeforeManualRetry = FakeImage.instances.length;
      shouldRotateUrl = true;
      loader.retryPage(0);

      // 续签返回前不得用过期旧 URL 新建 Image 请求
      expect(FakeImage.instances).toHaveLength(countBeforeManualRetry);
      expect(refreshSpy).toHaveBeenLastCalledWith({ force: true });

      resolveRefresh?.();
      await vi.waitFor(() => {
        expect(FakeImage.instances).toHaveLength(countBeforeManualRetry + 1);
      });
      expect(FakeImage.instances.at(-1)?.src).toBe(
        'https://storage.moelian.longlian.online/ExtractManga/w1/000001.webp?token=new1&t=200',
      );

      // 若续签返回相同 URL（非过期、普通网络瞬断），仍会真正发起单页重试
      FakeImage.instances.at(-1)?.fail();
      shouldRotateUrl = false;
      resolveRefresh?.();
      await vi.advanceTimersByTimeAsync(2_000);
      FakeImage.instances.at(-1)?.fail();
      await vi.advanceTimersByTimeAsync(2_000);
      FakeImage.instances.at(-1)?.fail();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(loader.getPageState(0).status).toBe('error');

      const countBeforeSameUrlRetry = FakeImage.instances.length;
      loader.retryPage(0);
      resolveRefresh?.();
      await vi.waitFor(() => {
        expect(FakeImage.instances).toHaveLength(countBeforeSameUrlRetry + 1);
      });
      expect(FakeImage.instances.at(-1)?.src).toBe(
        'https://storage.moelian.longlian.online/ExtractManga/w1/000001.webp?token=new1&t=200',
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('useDiscreteMangaReader 在末页之后衔接章末页且不污染页码进度，回翻与滑块均平滑退出', async () => {
    const pages = ref([
      { url: 'https://cdn.example.com/1.webp' },
      { url: 'https://cdn.example.com/2.webp' },
    ]);
    const totalUnits = computed(() => pages.value.length);
    const reportedUnits: Array<number> = [];

    const reader = mountComposable(() =>
      useDiscreteMangaReader({
        pages,
        totalUnits,
        resolveInitialUnit: () => 0,
        buildTargets: ({ currentUnit, direction, policy }) =>
          buildSinglePagePreloadTargets({
            currentIndex: currentUnit,
            totalPages: totalUnits.value,
            direction,
            policy,
          }),
        onUnitChange: (unit) => reportedUnits.push(unit),
      }),
    );

    expect(reader.hasEndSlide.value).toBe(true);
    expect(reader.totalSlides.value).toBe(3);
    expect(reader.showingChapterEnd.value).toBe(false);
    expect(reader.windowIndex.value).toBe(0);

    // 翻至末页
    reader.windowIndex.value = 1;
    await nextTick();
    expect(reader.currentUnit.value).toBe(1);
    expect(reader.sliderValue.value).toBe(2);
    expect(reader.showingChapterEnd.value).toBe(false);
    expect(reportedUnits).toEqual([1]);

    // 从末页继续向后翻进入章末页，currentUnit 与 sliderValue 仍锁定在末页不越界
    reader.windowIndex.value = 2;
    await nextTick();
    expect(reader.showingChapterEnd.value).toBe(true);
    expect(reader.windowIndex.value).toBe(2);
    expect(reader.currentUnit.value).toBe(1);
    expect(reader.sliderValue.value).toBe(2);
    expect(reportedUnits).toEqual([1]);

    // 回翻退回末页
    reader.windowIndex.value = 1;
    await nextTick();
    expect(reader.showingChapterEnd.value).toBe(false);
    expect(reader.windowIndex.value).toBe(1);
    expect(reader.currentUnit.value).toBe(1);

    // 再次进入章末页后通过 exitChapterEnd 返回末页
    reader.windowIndex.value = 2;
    expect(reader.showingChapterEnd.value).toBe(true);
    reader.exitChapterEnd();
    expect(reader.showingChapterEnd.value).toBe(false);
    expect(reader.windowIndex.value).toBe(1);

    // 拖动页码滑块时也自动退出章末页
    reader.windowIndex.value = 2;
    expect(reader.showingChapterEnd.value).toBe(true);
    reader.onSliderStart();
    expect(reader.showingChapterEnd.value).toBe(false);
    reader.onSliderEnd(1);
    await nextTick();
    expect(reader.currentUnit.value).toBe(0);
    expect(reader.windowIndex.value).toBe(0);
  });
});
