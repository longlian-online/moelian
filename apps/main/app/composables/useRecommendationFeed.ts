import type { RecallSource } from '@moelian/contracts/common';
import type { PublicRecommendationFeedOutput, PublicWorkSummary } from '@moelian/contracts/public';
import { onAfterHydration } from '~/lib/hydration';
import { getOrCreateRecommendationVisitorId } from '~/lib/recommendations/visitor';
import type { WorkLoadEvent } from '~/types/work-pagination';
import type { HomeContentScope } from '~/utils/homeSections';

export interface RecommendationFeedEntry {
  requestId: string;
  recallSource: RecallSource;
  position: number;
  work: PublicWorkSummary;
}

const DESKTOP_BATCH_SIZE = 8;
const MOBILE_INITIAL_BATCH_SIZE = 12;
const MOBILE_LOAD_MORE_BATCH_SIZE = 8;
const MAX_EXCLUDE_WORK_IDS = 50;
const DISMISS_EXIT_MS = 180;
const BACKFILL_ENTER_MS = 220;

const waitMs = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const toFeedEntries = (output: PublicRecommendationFeedOutput): Array<RecommendationFeedEntry> =>
  output.items.map((item) => ({
    requestId: output.requestId,
    recallSource: item.recallSource,
    position: item.position,
    work: item.work,
  }));

const buildExcludeWorkIds = (
  primaryIds: Iterable<number>,
  secondaryIds: Iterable<number>,
): Array<number> | undefined => {
  const unique = new Set<number>();
  for (const id of primaryIds) {
    unique.add(id);
    if (unique.size >= MAX_EXCLUDE_WORK_IDS) break;
  }
  if (unique.size < MAX_EXCLUDE_WORK_IDS) {
    for (const id of secondaryIds) {
      unique.add(id);
      if (unique.size >= MAX_EXCLUDE_WORK_IDS) break;
    }
  }
  return unique.size > 0 ? [...unique] : undefined;
};

export const useRecommendationFeed = (externalFilter?: Readonly<Ref<HomeContentScope>>) => {
  const nuxtApp = useNuxtApp();
  const publicApi = usePublicApi();
  const authStore = useUserAuthStore();
  const { isMobile } = useDevice();
  const tip = useTip();

  const activeFilter = ref<HomeContentScope>(externalFilter?.value ?? 'all');
  const items = ref<Array<RecommendationFeedEntry>>([]);
  const loading = ref(true);
  const refreshing = ref(false);
  const hasLoadedOnce = ref(false);
  const errorMessage = ref<string | null>(null);
  const dismissingIds = ref<Set<number>>(new Set());
  const enteringIds = ref<Set<number>>(new Set());
  const revision = ref(0);
  const hasMore = ref(true);

  const sessionDismissedIds = new Set<number>();
  const enteringTimers = new Map<number, ReturnType<typeof setTimeout>>();
  const auxControllers = new Set<AbortController>();
  let requestSeq = 0;
  let subjectEpoch = 0;
  let lastSubjectKey: string | null = null;
  let activeController: AbortController | null = null;
  let disposed = false;

  const isDisposed = () => disposed;
  const resolveSubjectKey = () => (authStore.user ? `u:${authStore.user.id}` : 'anon');

  const handleUnauthorizedFallback = (error: unknown): boolean => {
    if (!authStore.invalidateSessionOnUnauthorized(error)) {
      return false;
    }
    // 同步推进访客主体标识，避免 authStore.user 置空触发 watcher 二次重拉并中断当前兜底请求。
    lastSubjectKey = 'anon';
    subjectEpoch += 1;
    sessionDismissedIds.clear();
    return true;
  };

  const markEntering = (workId: number) => {
    const existingTimer = enteringTimers.get(workId);
    if (existingTimer !== undefined) {
      clearTimeout(existingTimer);
    }
    const next = new Set(enteringIds.value);
    next.add(workId);
    enteringIds.value = next;

    const timer = setTimeout(() => {
      enteringTimers.delete(workId);
      if (disposed) return;
      const cleaned = new Set(enteringIds.value);
      cleaned.delete(workId);
      enteringIds.value = cleaned;
    }, BACKFILL_ENTER_MS);
    enteringTimers.set(workId, timer);
  };

  const clearEnteringTimers = () => {
    for (const timer of enteringTimers.values()) {
      clearTimeout(timer);
    }
    enteringTimers.clear();
  };

  const fetchFeedBatch = async (options: {
    filter: HomeContentScope;
    limit: number;
    excludeWorkIds?: Array<number>;
    signal?: AbortSignal;
  }): Promise<PublicRecommendationFeedOutput> => {
    const contentType = resolveHomeContentType(options.filter);
    if (authStore.isLoggedIn) {
      try {
        return await useUserApi().recommendations.feed(
          {
            query: {
              contentType,
              limit: options.limit,
              excludeWorkIds: options.excludeWorkIds,
            },
          },
          { signal: options.signal },
        );
      } catch (error: unknown) {
        if (!handleUnauthorizedFallback(error)) {
          throw error;
        }
      }
    }

    const visitorId = getOrCreateRecommendationVisitorId();
    return publicApi.recommendations.feed(
      {
        query: {
          contentType,
          limit: options.limit,
          visitorId,
          excludeWorkIds: options.excludeWorkIds,
        },
      },
      { signal: options.signal },
    );
  };

  const cancelInflight = () => {
    if (activeController) {
      activeController.abort();
      activeController = null;
    }
    for (const controller of auxControllers) {
      controller.abort();
    }
    auxControllers.clear();
  };

  const loadBatch = async (options?: {
    filter?: HomeContentScope;
    excludeCurrent?: boolean;
    preserveExisting?: boolean;
  }) => {
    if (!import.meta.client) return;

    const targetFilter = options?.filter ?? activeFilter.value;
    const preserveExisting = options?.preserveExisting ?? hasLoadedOnce.value;
    const limit = isMobile.value ? MOBILE_INITIAL_BATCH_SIZE : DESKTOP_BATCH_SIZE;
    const excludeWorkIds = buildExcludeWorkIds(
      sessionDismissedIds,
      options?.excludeCurrent ? items.value.map((entry) => entry.work.id) : [],
    );

    cancelInflight();
    const controller = new AbortController();
    activeController = controller;
    const seq = ++requestSeq;

    if (preserveExisting && items.value.length > 0) {
      refreshing.value = true;
    } else {
      loading.value = true;
    }
    errorMessage.value = null;

    try {
      const output = await fetchFeedBatch({
        filter: targetFilter,
        limit,
        excludeWorkIds,
        signal: controller.signal,
      });
      if (seq !== requestSeq || controller.signal.aborted) return;

      const filtered = toFeedEntries(output).filter(
        (entry) => !sessionDismissedIds.has(entry.work.id),
      );
      items.value = isMobile.value ? filtered : filtered.slice(0, DESKTOP_BATCH_SIZE);
      hasLoadedOnce.value = true;
      hasMore.value = filtered.length > 0;
      revision.value += 1;
    } catch (error: unknown) {
      if (seq !== requestSeq || controller.signal.aborted) return;
      if (preserveExisting && items.value.length > 0) {
        tip.error(resolveOrpcErrorMessage(error, '刷新推荐失败，请稍后重试'));
      } else {
        errorMessage.value = resolveOrpcErrorMessage(error, '加载推荐失败，请稍后重试');
      }
    } finally {
      if (activeController === controller) {
        activeController = null;
      }
      if (seq === requestSeq) {
        loading.value = false;
        refreshing.value = false;
      }
    }
  };

  const selectFilter = (filter: HomeContentScope) => {
    if (activeFilter.value === filter && !errorMessage.value) return;
    activeFilter.value = filter;
    void loadBatch({ filter, excludeCurrent: false, preserveExisting: true });
  };

  const shuffleBatch = () => {
    if (loading.value || refreshing.value) return;
    void loadBatch({ excludeCurrent: true, preserveExisting: true });
  };

  const retry = () => {
    void loadBatch({ excludeCurrent: false, preserveExisting: false });
  };

  const loadMore = async ({ done }: WorkLoadEvent) => {
    if (!import.meta.client || isDisposed()) {
      done('empty');
      return;
    }
    if (!hasMore.value || loading.value || refreshing.value) {
      done(hasMore.value ? 'ok' : 'empty');
      return;
    }

    const expectedSeq = requestSeq;
    const expectedEpoch = subjectEpoch;
    const excludeWorkIds = buildExcludeWorkIds(
      sessionDismissedIds,
      items.value.slice(-MAX_EXCLUDE_WORK_IDS).map((entry) => entry.work.id),
    );
    const controller = new AbortController();
    auxControllers.add(controller);

    try {
      const output = await fetchFeedBatch({
        filter: activeFilter.value,
        limit: MOBILE_LOAD_MORE_BATCH_SIZE,
        excludeWorkIds,
        signal: controller.signal,
      });
      if (
        isDisposed() ||
        !isMobile.value ||
        expectedSeq !== requestSeq ||
        expectedEpoch !== subjectEpoch ||
        controller.signal.aborted
      ) {
        done('ok');
        return;
      }
      const currentIds = new Set(items.value.map((entry) => entry.work.id));
      const nextEntries = toFeedEntries(output).filter(
        (entry) => !currentIds.has(entry.work.id) && !sessionDismissedIds.has(entry.work.id),
      );
      if (nextEntries.length === 0) {
        hasMore.value = false;
        done('empty');
        return;
      }
      items.value = [...items.value, ...nextEntries];
      done('ok');
    } catch {
      if (isDisposed() || controller.signal.aborted) {
        done('ok');
        return;
      }
      done('error');
    } finally {
      auxControllers.delete(controller);
    }
  };

  const backfillDesktopSlot = async (
    expectedSeq: number,
    expectedEpoch: number,
    filter: HomeContentScope,
  ) => {
    if (isDisposed() || isMobile.value || items.value.length >= DESKTOP_BATCH_SIZE) return;
    const existingIds = new Set(items.value.map((entry) => entry.work.id));
    const excludeWorkIds = buildExcludeWorkIds(sessionDismissedIds, existingIds);
    const controller = new AbortController();
    auxControllers.add(controller);
    try {
      const output = await fetchFeedBatch({
        filter,
        limit: 1,
        excludeWorkIds,
        signal: controller.signal,
      });
      if (
        isDisposed() ||
        expectedSeq !== requestSeq ||
        expectedEpoch !== subjectEpoch ||
        activeFilter.value !== filter ||
        controller.signal.aborted ||
        items.value.length >= DESKTOP_BATCH_SIZE
      ) {
        return;
      }
      const currentIds = new Set(items.value.map((entry) => entry.work.id));
      const candidate = toFeedEntries(output).find(
        (entry) => !currentIds.has(entry.work.id) && !sessionDismissedIds.has(entry.work.id),
      );
      if (candidate) {
        items.value = [...items.value, candidate];
        markEntering(candidate.work.id);
      }
    } catch {
      // pass
    } finally {
      auxControllers.delete(controller);
    }
  };

  const dismissWork = async (workId: number) => {
    if (!import.meta.client || isDisposed() || dismissingIds.value.has(workId)) return;

    const index = items.value.findIndex((entry) => entry.work.id === workId);
    if (index < 0) return;

    const nextDismissing = new Set(dismissingIds.value);
    nextDismissing.add(workId);
    dismissingIds.value = nextDismissing;

    const currentFilter = activeFilter.value;
    const expectedSeq = requestSeq;
    const expectedEpoch = subjectEpoch;

    const runDismissRequest = async () => {
      if (authStore.isLoggedIn) {
        try {
          await useUserApi().recommendations.dismiss({ body: { workId } });
        } catch (error: unknown) {
          if (!handleUnauthorizedFallback(error)) {
            throw error;
          }
          const visitorId = getOrCreateRecommendationVisitorId();
          if (visitorId) {
            await publicApi.recommendations.dismiss({ body: { visitorId, workId } });
          }
        }
      } else {
        const visitorId = getOrCreateRecommendationVisitorId();
        if (visitorId) {
          await publicApi.recommendations.dismiss({ body: { visitorId, workId } });
        }
      }
    };

    try {
      // 退场动效与服务端请求并行，保证卡片平滑退场后再移除占位而不额外拖慢网络响应。
      await Promise.all([runDismissRequest(), waitMs(DISMISS_EXIT_MS)]);
      if (isDisposed()) return;

      if (expectedEpoch === subjectEpoch) {
        sessionDismissedIds.add(workId);
      }
      if (expectedSeq === requestSeq) {
        items.value = items.value.filter((entry) => entry.work.id !== workId);
        void backfillDesktopSlot(expectedSeq, subjectEpoch, currentFilter);
      }
      tip.info('已标记不感兴趣，后续将减少推荐');
    } catch (error: unknown) {
      if (isDisposed()) return;
      tip.error(resolveOrpcErrorMessage(error, '操作失败，请稍后重试'));
    } finally {
      if (!isDisposed()) {
        const cleaned = new Set(dismissingIds.value);
        cleaned.delete(workId);
        dismissingIds.value = cleaned;
      }
    }
  };

  if (import.meta.client) {
    let booted = false;

    const startInitialLoad = () => {
      if (booted) return;
      booted = true;
      lastSubjectKey = resolveSubjectKey();
      void loadBatch({ excludeCurrent: false, preserveExisting: false });
    };

    const stopHydration = onAfterHydration(nuxtApp, () => {
      if (authStore.hydrated) {
        startInitialLoad();
        return undefined;
      }
      const stopWaitAuth = watch(
        () => authStore.hydrated,
        (ready) => {
          if (!ready) return;
          stopWaitAuth();
          startInitialLoad();
        },
        { immediate: true },
      );
      return () => {
        stopWaitAuth();
      };
    });

    watch(
      () => authStore.user?.id ?? null,
      () => {
        if (!booted || !authStore.hydrated) return;
        const nextSubjectKey = resolveSubjectKey();
        if (nextSubjectKey === lastSubjectKey) return;
        lastSubjectKey = nextSubjectKey;
        subjectEpoch += 1;
        sessionDismissedIds.clear();
        void loadBatch({ excludeCurrent: false, preserveExisting: true });
      },
    );

    watch(isMobile, (mobile) => {
      if (!mobile && items.value.length > DESKTOP_BATCH_SIZE) {
        items.value = items.value.slice(0, DESKTOP_BATCH_SIZE);
      }
    });

    if (externalFilter) {
      watch(externalFilter, (nextFilter) => {
        if (!booted) {
          activeFilter.value = nextFilter;
          return;
        }
        selectFilter(nextFilter);
      });
    }

    onScopeDispose(() => {
      disposed = true;
      clearEnteringTimers();
      stopHydration();
      cancelInflight();
    });
  }

  return {
    activeFilter,
    items,
    loading,
    refreshing,
    hasLoadedOnce,
    errorMessage,
    dismissingIds,
    enteringIds,
    revision,
    hasMore,
    shuffleBatch,
    retry,
    loadMore,
    dismissWork,
  };
};
