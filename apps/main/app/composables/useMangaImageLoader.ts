import type { PublicChapterMangaPage } from '@moelian/contracts/public';
import { consumePrefetchedMangaImage } from '~/lib/manga/chapter-prefetch';
import {
  createMangaPreloadScheduler,
  IDLE_MANGA_PAGE_LOAD_ENTRY,
} from '~/lib/manga/preload-scheduler';
import type {
  MangaPageLoadEntry,
  MangaPreloadScheduler,
  PreloadTarget,
} from '~/lib/manga/preload-scheduler';

export interface UseMangaImageLoaderOptions {
  onPageLoaded?: (index: number, dimensions: { width: number; height: number }) => void;
}

export const useMangaImageLoader = (
  pages: MaybeRefOrGetter<Array<PublicChapterMangaPage>>,
  options: UseMangaImageLoaderOptions = {},
) => {
  const policy = useMangaPreloadPolicy();

  const pageStates = shallowRef<Array<MangaPageLoadEntry>>([]);
  let scheduler: MangaPreloadScheduler | null = null;
  let latestMountedIndices: ReadonlySet<number> = new Set();
  let latestTargets: Array<PreloadTarget> = [];
  let latestPaused = false;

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
      adoptPrefetchedImage: consumePrefetchedMangaImage,
      onChange: (nextStates) => {
        pageStates.value = nextStates;
      },
      onPageLoaded: options.onPageLoaded,
    });
    pageStates.value = scheduler.getStates();
    scheduler.setPaused(latestPaused);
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
    scheduler?.retryPage(index);
  };

  const getPageState = (index: number): Readonly<MangaPageLoadEntry> =>
    pageStates.value[index] ?? IDLE_MANGA_PAGE_LOAD_ENTRY;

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
