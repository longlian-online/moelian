import type { InjectionKey } from 'vue';

import { normalizeImageResourceKey } from '@moelian/contracts/common';
import type { PublicChapterContent } from '@moelian/contracts/public';
import {
  consumePrefetchedChapterImage,
  fetchChapterContentClientCached,
} from '~/lib/reader/chapter-prefetch';
import { createImagePreloadScheduler, IDLE_IMAGE_LOAD_ENTRY } from '~/lib/reader/preload-scheduler';
import type {
  ImageLoadEntry,
  ImagePreloadScheduler,
  PreloadTarget,
} from '~/lib/reader/preload-scheduler';

export type ReaderUrlRefreshHandler = (options?: {
  force?: boolean;
  chapterId?: number;
}) => Promise<void>;

const READER_URL_REFRESH_KEY: InjectionKey<ReaderUrlRefreshHandler> = Symbol('reader-url-refresh');
const DEFAULT_URL_REFRESH_COOLDOWN_MS = 15_000;
const DEFAULT_URL_REFRESH_ERROR_BACKOFF_MS = 2_000;

export interface UseChapterUrlRefreshOptions {
  chapterId: MaybeRefOrGetter<number>;
  enabled: MaybeRefOrGetter<boolean>;
  fetchFresh?: (chapterId: number) => Promise<PublicChapterContent>;
  onRefreshed: (content: PublicChapterContent) => void;
  cooldownMs?: number;
  errorBackoffMs?: number;
  now?: () => number;
}

const createDefaultChapterRefreshFetcher = (): ((
  chapterId: number,
) => Promise<PublicChapterContent>) => {
  const publicApi = usePublicApi();
  return (targetId) =>
    fetchChapterContentClientCached(
      targetId,
      () => publicApi.chapters.getContent({ params: { id: targetId } }),
      { bypassCache: true },
    );
};

export const useChapterUrlRefresh = (
  options: UseChapterUrlRefreshOptions,
): ReaderUrlRefreshHandler => {
  const cooldownMs = options.cooldownMs ?? DEFAULT_URL_REFRESH_COOLDOWN_MS;
  const errorBackoffMs = Math.min(
    cooldownMs,
    options.errorBackoffMs ?? DEFAULT_URL_REFRESH_ERROR_BACKOFF_MS,
  );
  const now = options.now ?? (() => performance.now());
  const fetchFresh = options.fetchFresh ?? createDefaultChapterRefreshFetcher();
  let inFlight: Promise<void> | null = null;
  let inFlightChapterId: number | null = null;
  let inFlightSeq = 0;
  let cooldownUntil = -Infinity;

  watch(
    () => toValue(options.chapterId),
    () => {
      cooldownUntil = -Infinity;
    },
  );

  const refresh: ReaderUrlRefreshHandler = (refreshOptions) => {
    if (import.meta.server || typeof window === 'undefined' || !toValue(options.enabled)) {
      return Promise.resolve();
    }
    const targetChapterId = refreshOptions?.chapterId ?? toValue(options.chapterId);
    if (inFlight && inFlightChapterId === targetChapterId) {
      return inFlight;
    }
    const currentNow = now();
    if (!refreshOptions?.force && currentNow < cooldownUntil) {
      return Promise.resolve();
    }
    // 失败时仅进入短退避窗防同屏并发风暴，成功后才升级为完整冷却窗。
    cooldownUntil = currentNow + errorBackoffMs;
    const currentSeq = inFlightSeq + 1;
    inFlightSeq = currentSeq;
    inFlightChapterId = targetChapterId;
    const task = (async () => {
      try {
        const fresh = await fetchFresh(targetChapterId);
        if (
          refreshOptions?.chapterId !== undefined ||
          toValue(options.chapterId) === targetChapterId
        ) {
          cooldownUntil = now() + cooldownMs;
          options.onRefreshed(fresh);
        }
      } catch {
        // pass
      } finally {
        if (inFlightSeq === currentSeq) {
          inFlight = null;
          inFlightChapterId = null;
        }
      }
    })();
    inFlight = task;
    return task;
  };

  provide(READER_URL_REFRESH_KEY, refresh);
  return refresh;
};

export interface UseReaderImageLoaderOptions {
  onPageLoaded?: (index: number, dimensions: { width: number; height: number }) => void;
  onRefreshExpiredUrls?: ReaderUrlRefreshHandler;
  resolveChapterIdForIndex?: (index: number) => number | undefined;
}

const findContiguousOverlap = (
  prevKeys: Array<string>,
  nextKeys: Array<string>,
): {
  removeFront: number;
  removeBack: number;
  prependCount: number;
  appendCount: number;
} | null => {
  if (prevKeys.length === 0 || nextKeys.length === 0) return null;
  // 支持纯追加、纯前插，以及 2 章滑动窗口的前删后增 / 前增后删。
  if (
    nextKeys.length > prevKeys.length &&
    prevKeys.every((key, index) => nextKeys[index] === key)
  ) {
    return {
      removeFront: 0,
      removeBack: 0,
      prependCount: 0,
      appendCount: nextKeys.length - prevKeys.length,
    };
  }
  const purePrependOffset = nextKeys.length - prevKeys.length;
  if (
    purePrependOffset > 0 &&
    prevKeys.every((key, index) => nextKeys[index + purePrependOffset] === key)
  ) {
    return {
      removeFront: 0,
      removeBack: 0,
      prependCount: purePrependOffset,
      appendCount: 0,
    };
  }

  // 向前滑动窗口：丢弃前部旧页、保留旧尾部连续段并追加新页。
  for (let removeFront = 1; removeFront < prevKeys.length; removeFront += 1) {
    const overlapLen = prevKeys.length - removeFront;
    if (overlapLen > nextKeys.length) continue;
    let matched = true;
    for (let i = 0; i < overlapLen; i += 1) {
      if (prevKeys[removeFront + i] !== nextKeys[i]) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return {
        removeFront,
        removeBack: 0,
        prependCount: 0,
        appendCount: nextKeys.length - overlapLen,
      };
    }
  }

  // 向后滑动窗口：前插新页、保留旧头部连续段并丢弃后部旧页。
  for (let removeBack = 1; removeBack < prevKeys.length; removeBack += 1) {
    const overlapLen = prevKeys.length - removeBack;
    const prependCount = nextKeys.length - overlapLen;
    if (prependCount < 0) continue;
    let matched = true;
    for (let i = 0; i < overlapLen; i += 1) {
      if (prevKeys[i] !== nextKeys[prependCount + i]) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return {
        removeFront: 0,
        removeBack,
        prependCount,
        appendCount: 0,
      };
    }
  }

  return null;
};

export const useReaderImageLoader = (
  items: MaybeRefOrGetter<Array<{ url: string }>>,
  options: UseReaderImageLoaderOptions = {},
) => {
  const policy = useReaderPreloadPolicy();
  const injectedRefresh = inject(READER_URL_REFRESH_KEY, undefined);
  const refreshExpiredUrls = options.onRefreshExpiredUrls ?? injectedRefresh;

  const pageStates = shallowRef<Array<ImageLoadEntry>>([]);
  let scheduler: ImagePreloadScheduler | null = null;
  let previousResourceKeys: Array<string> = [];
  let latestMountedIndices: ReadonlySet<number> = new Set();
  let latestTargets: Array<PreloadTarget> = [];
  let latestPaused = false;

  const resourceKeysKey = computed(() =>
    toValue(items)
      .map((item) => normalizeImageResourceKey(item.url))
      .join('\n'),
  );

  const rawUrlsKey = computed(() =>
    toValue(items)
      .map((item) => item.url)
      .join('\n'),
  );

  const rebuildScheduler = () => {
    scheduler?.dispose();
    const urls = toValue(items).map((item) => item.url);
    scheduler = createImagePreloadScheduler({
      urls,
      concurrency: policy.value.concurrency,
      adoptPrefetchedImage: consumePrefetchedChapterImage,
      onChange: (nextStates) => {
        pageStates.value = nextStates;
      },
      onPageLoaded: options.onPageLoaded,
      onLoadFailure: (failedIndex) => {
        const chapterId = options.resolveChapterIdForIndex?.(failedIndex);
        void refreshExpiredUrls?.(chapterId === undefined ? undefined : { chapterId });
      },
    });
    pageStates.value = scheduler.getStates();
    scheduler.setPaused(latestPaused);
    scheduler.setMountedIndices(latestMountedIndices);
    if (latestTargets.length > 0) {
      scheduler.setTargets(latestTargets);
    }
  };

  watch(
    resourceKeysKey,
    () => {
      const currentItems = toValue(items);
      const nextKeys = currentItems.map((item) => normalizeImageResourceKey(item.url));
      const activeScheduler = scheduler;
      const overlap = activeScheduler
        ? findContiguousOverlap(previousResourceKeys, nextKeys)
        : null;

      if (activeScheduler && overlap) {
        const prevLen = previousResourceKeys.length;
        const delta = overlap.prependCount - overlap.removeFront;
        const keptOldEnd = prevLen - overlap.removeBack;
        const nextMounted = new Set<number>();
        for (const index of latestMountedIndices) {
          if (index >= overlap.removeFront && index < keptOldEnd) {
            nextMounted.add(index + delta);
          }
        }
        latestMountedIndices = nextMounted;
        latestTargets = latestTargets
          .filter((target) => target.index >= overlap.removeFront && target.index < keptOldEnd)
          .map((target) => ({
            index: target.index + delta,
            priority: target.priority,
            shouldDecode: target.shouldDecode,
          }));

        const prependUrls =
          overlap.prependCount > 0
            ? currentItems.slice(0, overlap.prependCount).map((item) => item.url)
            : [];
        const appendUrls =
          overlap.appendCount > 0
            ? currentItems.slice(currentItems.length - overlap.appendCount).map((item) => item.url)
            : [];

        previousResourceKeys = nextKeys;
        activeScheduler.spliceWindow({
          removeFront: overlap.removeFront,
          removeBack: overlap.removeBack,
          prependUrls,
          appendUrls,
        });
        return;
      }

      previousResourceKeys = nextKeys;
      rebuildScheduler();
    },
    { immediate: true },
  );

  watch(rawUrlsKey, () => {
    scheduler?.updateUrls(toValue(items).map((item) => item.url));
  });

  watch(
    () => policy.value.concurrency,
    (nextConcurrency) => {
      scheduler?.setConcurrency(nextConcurrency);
    },
    { flush: 'sync' },
  );

  onBeforeUnmount(() => {
    scheduler?.dispose();
    scheduler = null;
  });

  const setMountedIndices = (indices: ReadonlySet<number>) => {
    latestMountedIndices = indices;
    scheduler?.setMountedIndices(indices);
  };

  const setTargets = (targets: Array<PreloadTarget>) => {
    latestTargets = targets;
    scheduler?.setTargets(targets);
  };

  const setPaused = (paused: boolean) => {
    latestPaused = paused;
    scheduler?.setPaused(paused);
  };

  const retryPage = (index: number) => {
    if (!refreshExpiredUrls) {
      scheduler?.retryPage(index);
      return;
    }
    const activeScheduler = scheduler;
    if (!activeScheduler) return;
    const beforeUrl = toValue(items)[index]?.url;
    const chapterId = options.resolveChapterIdForIndex?.(index);
    void refreshExpiredUrls(
      chapterId === undefined ? { force: true } : { force: true, chapterId },
    ).finally(() => {
      if (scheduler !== activeScheduler) return;
      const nextUrls = toValue(items).map((item) => item.url);
      // 显式同步最新 URL，避免早于 Vue watch(rawUrlsKey) 触发时误用旧过期链接重发。
      activeScheduler.updateUrls(nextUrls);
      const afterUrl = nextUrls[index];
      const currentStatus = activeScheduler.getStates()[index]?.status;
      if (afterUrl === beforeUrl || currentStatus === 'error' || currentStatus === 'idle') {
        activeScheduler.retryPage(index);
      }
    });
  };

  const getPageState = (index: number): Readonly<ImageLoadEntry> =>
    pageStates.value[index] ?? IDLE_IMAGE_LOAD_ENTRY;

  const getImageElement = (index: number): HTMLImageElement | undefined =>
    scheduler?.getImageElement(index);

  return {
    policy,
    getPageState,
    getImageElement,
    setMountedIndices,
    setTargets,
    setPaused,
    retryPage,
  };
};
