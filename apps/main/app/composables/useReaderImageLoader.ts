import { consumePrefetchedChapterImage } from '~/lib/reader/chapter-prefetch';
import { createImagePreloadScheduler, IDLE_IMAGE_LOAD_ENTRY } from '~/lib/reader/preload-scheduler';
import type {
  ImageLoadEntry,
  ImagePreloadScheduler,
  PreloadTarget,
} from '~/lib/reader/preload-scheduler';

export interface UseReaderImageLoaderOptions {
  onPageLoaded?: (index: number, dimensions: { width: number; height: number }) => void;
}

export const useReaderImageLoader = (
  items: MaybeRefOrGetter<Array<{ url: string }>>,
  options: UseReaderImageLoaderOptions = {},
) => {
  const policy = useReaderPreloadPolicy();

  const pageStates = shallowRef<Array<ImageLoadEntry>>([]);
  let scheduler: ImagePreloadScheduler | null = null;
  let latestMountedIndices: ReadonlySet<number> = new Set();
  let latestTargets: Array<PreloadTarget> = [];
  let latestPaused = false;

  const urlsKey = computed(() =>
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
