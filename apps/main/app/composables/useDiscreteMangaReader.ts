import type { PublicChapterMangaPage } from '@moelian/contracts/public';
import { buildCenteredMountedIndices } from '~/lib/manga/discrete-window';
import type { ReaderPreloadPolicy, ReadingDirection } from '~/lib/reader/preload-policy';
import type { PreloadTarget } from '~/lib/reader/preload-scheduler';

export interface UseDiscreteMangaReaderOptions {
  pages: MaybeRefOrGetter<Array<PublicChapterMangaPage>>;
  totalUnits: ComputedRef<number>;
  resolveInitialUnit: () => number;
  resolveMountedPageIndices?: (mountedUnits: Set<number>) => Set<number>;
  buildTargets: (params: {
    currentUnit: number;
    direction: ReadingDirection;
    policy: ReaderPreloadPolicy;
  }) => Array<PreloadTarget>;
  onUnitChange: (unitIndex: number) => void;
}

export const useDiscreteMangaReader = (options: UseDiscreteMangaReaderOptions) => {
  const clampUnit = (unit: number): number =>
    Math.min(Math.max(0, Math.floor(unit)), Math.max(0, options.totalUnits.value - 1));

  // 在 setup 期直接落定初始单元，避免 onMounted 改值触发 watch 误报 progressChange。
  const initialUnit = clampUnit(options.resolveInitialUnit());
  const currentUnit = ref(initialUnit);
  const showingChapterEnd = ref(false);
  const sliderValue = ref(initialUnit + 1);
  const flipDirection = ref<ReadingDirection>(1);
  const isUserSliding = ref(false);
  let committingFromSlider = false;

  const hasEndSlide = computed(() => options.totalUnits.value > 0);
  const totalSlides = computed(() => (hasEndSlide.value ? options.totalUnits.value + 1 : 0));
  const windowIndex = computed({
    get: () =>
      showingChapterEnd.value && hasEndSlide.value ? options.totalUnits.value : currentUnit.value,
    set: (value: number) => {
      if (hasEndSlide.value && value >= options.totalUnits.value) {
        showingChapterEnd.value = true;
        const lastUnit = options.totalUnits.value - 1;
        if (currentUnit.value !== lastUnit) {
          currentUnit.value = lastUnit;
        }
        return;
      }
      showingChapterEnd.value = false;
      currentUnit.value = clampUnit(value);
    },
  });

  const exitChapterEnd = () => {
    showingChapterEnd.value = false;
  };

  const loader = useReaderImageLoader(options.pages);

  const mountedUnits = computed<Set<number>>(() =>
    buildCenteredMountedIndices(currentUnit.value, options.totalUnits.value),
  );

  const mountedPageIndices = computed<Set<number>>(() =>
    options.resolveMountedPageIndices
      ? options.resolveMountedPageIndices(mountedUnits.value)
      : mountedUnits.value,
  );

  const syncPreloadWindow = () => {
    loader.setMountedIndices(mountedPageIndices.value);
    loader.setTargets(
      options.buildTargets({
        currentUnit: currentUnit.value,
        direction: flipDirection.value,
        policy: loader.policy.value,
      }),
    );
  };

  const commitSliderValue = (value: number, resetDirection: boolean) => {
    showingChapterEnd.value = false;
    const targetUnit = clampUnit(value - 1);
    sliderValue.value = targetUnit + 1;
    if (resetDirection) {
      flipDirection.value = 1;
    }
    if (currentUnit.value !== targetUnit) {
      committingFromSlider = true;
      currentUnit.value = targetUnit;
    }
    syncPreloadWindow();
  };

  const onSliderStart = () => {
    showingChapterEnd.value = false;
    isUserSliding.value = true;
    loader.setPaused(true);
  };

  const onSliderUpdate = (value: number) => {
    sliderValue.value = value;
    if (!isUserSliding.value) {
      commitSliderValue(value, false);
    }
  };

  const onSliderEnd = (value: number) => {
    isUserSliding.value = false;
    commitSliderValue(value, true);
    loader.setPaused(false);
  };

  onMounted(() => {
    syncPreloadWindow();
  });

  watch(currentUnit, (newVal, oldVal) => {
    const fromSlider = committingFromSlider;
    committingFromSlider = false;
    if (!fromSlider && newVal !== oldVal && !isUserSliding.value) {
      flipDirection.value = newVal < oldVal ? -1 : 1;
    }
    if (!isUserSliding.value) {
      sliderValue.value = newVal + 1;
    }
    options.onUnitChange(newVal);
    if (!fromSlider && !isUserSliding.value) {
      syncPreloadWindow();
    }
  });

  watch(
    () => [loader.policy.value, options.totalUnits.value] as const,
    ([, units]) => {
      if (units <= 0) {
        showingChapterEnd.value = false;
      }
      if (!isUserSliding.value) {
        syncPreloadWindow();
      }
    },
  );

  return {
    loader,
    currentUnit,
    windowIndex,
    totalSlides,
    hasEndSlide,
    showingChapterEnd,
    exitChapterEnd,
    sliderValue,
    mountedUnits,
    mountedPageIndices,
    onSliderStart,
    onSliderUpdate,
    onSliderEnd,
  };
};
