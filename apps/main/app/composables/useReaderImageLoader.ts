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

export type ReaderUrlRefreshHandler = (options?: { force?: boolean }) => Promise<void>;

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
    const targetChapterId = toValue(options.chapterId);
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
        if (toValue(options.chapterId) === targetChapterId) {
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
}

export const useReaderImageLoader = (
  items: MaybeRefOrGetter<Array<{ url: string }>>,
  options: UseReaderImageLoaderOptions = {},
) => {
  const policy = useReaderPreloadPolicy();
  const injectedRefresh = inject(READER_URL_REFRESH_KEY, undefined);
  const refreshExpiredUrls = options.onRefreshExpiredUrls ?? injectedRefresh;

  const pageStates = shallowRef<Array<ImageLoadEntry>>([]);
  let scheduler: ImagePreloadScheduler | null = null;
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
      onLoadFailure: () => {
        void refreshExpiredUrls?.();
      },
    });
    pageStates.value = scheduler.getStates();
    scheduler.setPaused(latestPaused);
    scheduler.setMountedIndices(latestMountedIndices);
    if (latestTargets.length > 0) {
      scheduler.setTargets(latestTargets);
    }
  };

  watch(resourceKeysKey, rebuildScheduler, { immediate: true });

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
    void refreshExpiredUrls({ force: true }).finally(() => {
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
