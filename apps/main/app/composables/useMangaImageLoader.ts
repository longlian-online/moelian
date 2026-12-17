import type { PublicChapterMangaPage } from '@moelian/contracts/public';
import {
  getBrowserNetworkConnection,
  readBrowserNetworkHint,
  resolvePreloadPolicy,
} from '~/lib/manga/preload-policy';
import type { MangaPreloadPolicy, NetworkConnectionHint } from '~/lib/manga/preload-policy';
import { createMangaPreloadScheduler } from '~/lib/manga/preload-scheduler';
import type {
  MangaPageLoadEntry,
  MangaPreloadScheduler,
  PreloadTarget,
} from '~/lib/manga/preload-scheduler';

const IDLE_PAGE_STATE: Readonly<MangaPageLoadEntry> = {
  status: 'idle',
  priority: 'auto',
  shouldDecode: false,
  attempts: 0,
  retryCount: 0,
  decoded: false,
};

export interface UseMangaImageLoaderOptions {
  onPageLoaded?: (index: number, dimensions: { width: number; height: number }) => void;
}

export const useMangaImageLoader = (
  pages: MaybeRefOrGetter<Array<PublicChapterMangaPage>>,
  options: UseMangaImageLoaderOptions = {},
) => {
  const { isMobile } = useDevice();
  const networkHint = ref<NetworkConnectionHint>(
    import.meta.client ? readBrowserNetworkHint() : {},
  );
  const policy = computed<MangaPreloadPolicy>(() =>
    resolvePreloadPolicy(isMobile.value, networkHint.value),
  );

  const pageStates = shallowRef<Array<MangaPageLoadEntry>>([]);
  let scheduler: MangaPreloadScheduler | null = null;
  let latestMountedIndices: ReadonlySet<number> = new Set();
  let latestTargets: Array<PreloadTarget> = [];

  const urlsKey = computed(() =>
    toValue(pages)
      .map((page) => page.url)
      .join('\n'),
  );

  const rebuildScheduler = () => {
    scheduler?.dispose();
    const urls = toValue(pages).map((page) => page.url);
    scheduler = createMangaPreloadScheduler({
      urls,
      concurrency: policy.value.concurrency,
      onChange: (nextStates) => {
        pageStates.value = nextStates;
      },
      onPageLoaded: options.onPageLoaded,
    });
    pageStates.value = scheduler.getStates();
    scheduler.setMountedIndices(latestMountedIndices);
    if (latestTargets.length > 0) {
      scheduler.setTargets(latestTargets);
    }
  };

  watch(urlsKey, rebuildScheduler, { immediate: true });

  watch(
    () => policy.value.concurrency,
    (nextConcurrency) => {
      scheduler?.setConcurrency(nextConcurrency);
    },
  );

  const handleConnectionChange = () => {
    networkHint.value = readBrowserNetworkHint();
  };

  onMounted(() => {
    const connection = getBrowserNetworkConnection();
    connection?.addEventListener?.('change', handleConnectionChange);
  });

  onBeforeUnmount(() => {
    const connection = getBrowserNetworkConnection();
    connection?.removeEventListener?.('change', handleConnectionChange);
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

  const markLoaded = (
    index: number,
    info: { width: number; height: number; decoded?: boolean },
  ) => {
    scheduler?.markLoaded(index, info);
  };

  const markError = (index: number) => {
    scheduler?.markError(index);
  };

  const cancelInFlight = (index: number) => {
    scheduler?.cancelInFlight(index);
  };

  const retryPage = (index: number) => {
    scheduler?.retryPage(index);
  };

  const getPageState = (index: number): Readonly<MangaPageLoadEntry> =>
    pageStates.value[index] ?? IDLE_PAGE_STATE;

  return {
    policy,
    pageStates,
    getPageState,
    setMountedIndices,
    setTargets,
    markLoaded,
    markError,
    cancelInFlight,
    retryPage,
  };
};
