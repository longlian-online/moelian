import type { RecommendationAttribution } from '@moelian/contracts/common';
import { buildRecommendationImpressionKey } from '~/lib/recommendations/attribution';

export interface RecommendationTrackableCard {
  workId: number;
  attribution: RecommendationAttribution;
}

const IMPRESSION_VISIBILITY_RATIO = 0.5;
const IMPRESSION_DWELL_MS = 300;
const IMPRESSION_FLUSH_DELAY_MS = 800;
const IMPRESSION_FLUSH_BATCH_SIZE = 20;

export const useRecommendationAnalytics = (
  containerRef: Ref<HTMLElement | null>,
  cardsRef: ComputedRef<ReadonlyArray<RecommendationTrackableCard>>,
) => {
  const { trackRecommendationImpressions, trackRecommendationClick } = useAnalytics();

  const seenKeys = new Set<string>();
  const pendingQueue: Array<RecommendationTrackableCard> = [];
  const dwellTimers = new Map<string, ReturnType<typeof setTimeout>>();
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let observer: IntersectionObserver | null = null;
  let observedElements = new Set<HTMLElement>();
  let disposed = false;

  const cardByWorkId = computed(() => {
    const map = new Map<number, RecommendationTrackableCard>();
    for (const card of cardsRef.value) {
      map.set(card.workId, card);
    }
    return map;
  });

  const flushImpressions = () => {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (pendingQueue.length === 0) return;
    const batch = pendingQueue.splice(0, pendingQueue.length);
    trackRecommendationImpressions(batch);
  };

  const enqueueImpression = (card: RecommendationTrackableCard) => {
    const key = buildRecommendationImpressionKey(card.attribution.requestId, card.workId);
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    pendingQueue.push(card);

    if (pendingQueue.length >= IMPRESSION_FLUSH_BATCH_SIZE) {
      flushImpressions();
      return;
    }
    flushTimer ??= setTimeout(flushImpressions, IMPRESSION_FLUSH_DELAY_MS);
  };

  const clearDwellTimer = (key: string) => {
    const timer = dwellTimers.get(key);
    if (timer !== undefined) {
      clearTimeout(timer);
      dwellTimers.delete(key);
    }
  };

  const clearAllDwellTimers = () => {
    for (const timer of dwellTimers.values()) {
      clearTimeout(timer);
    }
    dwellTimers.clear();
  };

  const ensureObserver = (): IntersectionObserver | null => {
    if (!import.meta.client || disposed || typeof IntersectionObserver === 'undefined') {
      return null;
    }
    if (observer) return observer;
    observer = new IntersectionObserver(
      (entries) => {
        if (disposed) return;
        for (const entry of entries) {
          const rawId = entry.target.getAttribute('data-work-id');
          const workId = rawId ? Number(rawId) : Number.NaN;
          const card = Number.isInteger(workId) ? cardByWorkId.value.get(workId) : undefined;
          if (!card) continue;

          const key = buildRecommendationImpressionKey(card.attribution.requestId, card.workId);
          if (seenKeys.has(key)) continue;

          if (entry.isIntersecting && entry.intersectionRatio >= IMPRESSION_VISIBILITY_RATIO) {
            if (!dwellTimers.has(key)) {
              const timer = setTimeout(() => {
                dwellTimers.delete(key);
                if (!disposed) {
                  enqueueImpression(card);
                }
              }, IMPRESSION_DWELL_MS);
              dwellTimers.set(key, timer);
            }
          } else {
            clearDwellTimer(key);
          }
        }
      },
      { threshold: IMPRESSION_VISIBILITY_RATIO },
    );
    return observer;
  };

  const observeCards = () => {
    if (!import.meta.client || disposed) return;
    const container = containerRef.value;
    if (!container) {
      observer?.disconnect();
      observedElements.clear();
      clearAllDwellTimers();
      return;
    }

    const activeObserver = ensureObserver();
    if (!activeObserver) return;

    const currentElements = new Set(container.querySelectorAll<HTMLElement>('[data-work-id]'));
    for (const element of observedElements) {
      if (!currentElements.has(element)) {
        activeObserver.unobserve(element);
      }
    }
    for (const element of currentElements) {
      if (!observedElements.has(element)) {
        activeObserver.observe(element);
      }
    }
    observedElements = currentElements;

    const activeKeys = new Set(
      cardsRef.value.map((card) =>
        buildRecommendationImpressionKey(card.attribution.requestId, card.workId),
      ),
    );
    for (const key of dwellTimers.keys()) {
      if (!activeKeys.has(key)) {
        clearDwellTimer(key);
      }
    }
  };

  const recordCardClick = (workId: number) => {
    const card = cardByWorkId.value.get(workId);
    if (!card) return;
    enqueueImpression(card);
    flushImpressions();
    trackRecommendationClick(card.workId, card.attribution);
  };

  if (import.meta.client) {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushImpressions();
      }
    };

    onMounted(() => {
      document.addEventListener('visibilitychange', handleVisibilityChange);
      window.addEventListener('pagehide', flushImpressions);
      watch(
        [containerRef, cardsRef],
        async () => {
          await nextTick();
          if (disposed) return;
          observeCards();
        },
        { immediate: true },
      );
    });

    onBeforeUnmount(() => {
      disposed = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', flushImpressions);
      observer?.disconnect();
      observer = null;
      observedElements.clear();
      clearAllDwellTimers();
      flushImpressions();
    });
  }

  return {
    recordCardClick,
    flushImpressions,
  };
};
