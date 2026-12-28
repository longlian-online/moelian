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

  const observeCards = () => {
    if (!import.meta.client || typeof IntersectionObserver === 'undefined') return;
    observer?.disconnect();
    clearAllDwellTimers();

    const container = containerRef.value;
    if (!container) return;

    observer = new IntersectionObserver(
      (entries) => {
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
                enqueueImpression(card);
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

    const elements = container.querySelectorAll<HTMLElement>('[data-work-id]');
    for (const element of elements) {
      observer.observe(element);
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
          observeCards();
        },
        { immediate: true },
      );
    });

    onBeforeUnmount(() => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', flushImpressions);
      observer?.disconnect();
      observer = null;
      clearAllDwellTimers();
      flushImpressions();
    });
  }

  return {
    recordCardClick,
    flushImpressions,
  };
};
