import type { PublicWorkListOutput, PublicWorkSummary } from '@moelian/contracts/public';
import type { WorkLoadEvent } from '~/types/work-pagination';

interface RetainedPaginationSnapshot {
  items: Array<PublicWorkSummary>;
  firstPageSize: number;
  total: number;
}

interface InFlightRequest {
  controller: AbortController;
  abortedByPause: boolean;
}

type PendingWaitOutcome = 'continue' | 'pause' | 'cancel';

export const useWorkPagination = (options: {
  firstPage: MaybeRefOrGetter<PublicWorkListOutput | null | undefined>;
  resetKey: MaybeRefOrGetter<unknown>;
  pending?: MaybeRefOrGetter<boolean>;
  keepPreviousData?: boolean;
  clearPreviousWhen?: MaybeRefOrGetter<boolean>;
  requestPage: (page: number, signal: AbortSignal) => Promise<PublicWorkListOutput>;
}) => {
  const additions = shallowRef<Array<PublicWorkSummary>>([]);
  const revision = ref(0);
  const retained = shallowRef<RetainedPaginationSnapshot | null>(null);
  let page = 1;
  let exhausted = false;
  let paused = false;
  let interruptedByPause = false;
  let activeRequest: InFlightRequest | null = null;
  let pendingWaitCancel: ((reason: 'pause' | 'cancel') => void) | null = null;
  let committedResetKey = toValue(options.resetKey);
  let committedFirstPage = toValue(options.firstPage);

  const isPending = () => Boolean(toValue(options.pending));
  const shouldClearPrevious = () => Boolean(toValue(options.clearPreviousWhen));

  const hasRetained = computed(() => retained.value !== null);
  const isRefreshing = computed(
    () => Boolean(options.keepPreviousData) && retained.value !== null && isPending(),
  );
  const showInitialLoading = computed(() => isPending() && !hasRetained.value);

  const works = computed(() => {
    if (isRefreshing.value && retained.value) {
      return retained.value.items;
    }
    return [...(toValue(options.firstPage)?.items ?? []), ...additions.value];
  });

  const total = computed(() => {
    if (isRefreshing.value && retained.value) {
      return retained.value.total;
    }
    return toValue(options.firstPage)?.total ?? 0;
  });

  const hasMultiplePages = computed(() => {
    if (isRefreshing.value && retained.value) {
      return retained.value.total > retained.value.firstPageSize;
    }
    const first = toValue(options.firstPage);
    return (first?.total ?? 0) > (first?.items.length ?? 0);
  });

  const abortPendingWork = (reason: 'pause' | 'cancel' = 'cancel') => {
    if (activeRequest) {
      if (reason === 'pause') activeRequest.abortedByPause = true;
      activeRequest.controller.abort();
      activeRequest = null;
    }
    if (pendingWaitCancel) {
      const cancel = pendingWaitCancel;
      pendingWaitCancel = null;
      cancel(reason);
    }
  };

  const pause = () => {
    paused = true;
    if (activeRequest || pendingWaitCancel) {
      interruptedByPause = true;
      abortPendingWork('pause');
    }
  };

  const resume = () => {
    paused = false;
    const shouldResume = interruptedByPause && !exhausted;
    interruptedByPause = false;
    return shouldResume;
  };

  const captureSnapshot = (sourceFirstPage: PublicWorkListOutput | null | undefined) => {
    if (!options.keepPreviousData || !sourceFirstPage || shouldClearPrevious()) return;
    retained.value = {
      items: [...sourceFirstPage.items, ...additions.value],
      firstPageSize: sourceFirstPage.items.length,
      total: sourceFirstPage.total,
    };
  };

  const resetPagination = () => {
    abortPendingWork('cancel');
    additions.value = [];
    page = 1;
    exhausted = false;
    interruptedByPause = false;
    revision.value++;
  };

  const commitSettledIfChanged = () => {
    const nextResetKey = toValue(options.resetKey);
    const nextFirstPage = toValue(options.firstPage);
    if (nextResetKey === committedResetKey && nextFirstPage === committedFirstPage) {
      return;
    }
    const hadCommittedData = committedFirstPage !== undefined && committedFirstPage !== null;
    committedResetKey = nextResetKey;
    committedFirstPage = nextFirstPage;
    if (hadCommittedData || additions.value.length > 0) {
      resetPagination();
    } else {
      abortPendingWork();
      page = 1;
      exhausted = false;
    }
    captureSnapshot(nextFirstPage);
  };

  if (!isPending()) {
    captureSnapshot(committedFirstPage);
  }

  const handleSourceChange = () => {
    abortPendingWork();
    if (!options.keepPreviousData) {
      committedResetKey = toValue(options.resetKey);
      committedFirstPage = toValue(options.firstPage);
      resetPagination();
      return;
    }
    if (!isPending()) {
      commitSettledIfChanged();
    }
  };

  watch([() => toValue(options.resetKey), () => toValue(options.firstPage)], handleSourceChange, {
    flush: 'sync',
  });

  if (options.keepPreviousData && options.pending) {
    watch(
      isPending,
      (loading) => {
        if (!loading) {
          commitSettledIfChanged();
        }
      },
      { flush: 'sync' },
    );
  }

  if (options.clearPreviousWhen) {
    watch(
      shouldClearPrevious,
      (shouldClear) => {
        if (!shouldClear) return;
        retained.value = null;
        committedResetKey = toValue(options.resetKey);
        committedFirstPage = null;
        if (additions.value.length > 0) {
          resetPagination();
        } else {
          abortPendingWork();
        }
      },
      { immediate: true, flush: 'sync' },
    );
  }

  onScopeDispose(() => abortPendingWork('cancel'));

  const waitForPendingToClear = (): Promise<PendingWaitOutcome> =>
    new Promise((resolve) => {
      if (!isPending()) {
        resolve('continue');
        return;
      }
      let settled = false;
      const finish = (outcome: PendingWaitOutcome) => {
        if (settled) return;
        settled = true;
        stop();
        if (pendingWaitCancel === cancel) pendingWaitCancel = null;
        resolve(outcome);
      };
      const cancel = (reason: 'pause' | 'cancel') => finish(reason);
      const stop = watch(
        isPending,
        (loading) => {
          if (!loading) finish('continue');
        },
        { flush: 'sync' },
      );
      pendingWaitCancel = cancel;
    });

  const loadMore = async ({ done }: WorkLoadEvent) => {
    if (paused) {
      interruptedByPause = true;
      done('ok');
      return;
    }
    if (activeRequest) {
      done('ok');
      return;
    }
    if (isPending()) {
      const outcome = await waitForPendingToClear();
      done(outcome === 'cancel' ? 'empty' : 'ok');
      return;
    }
    const first = toValue(options.firstPage);
    if (!first || exhausted || works.value.length >= first.total) {
      done('empty');
      return;
    }
    const currentRequest: InFlightRequest = {
      controller: new AbortController(),
      abortedByPause: false,
    };
    activeRequest = currentRequest;
    try {
      const result = await options.requestPage(page + 1, currentRequest.controller.signal);
      if (currentRequest.controller.signal.aborted || activeRequest !== currentRequest) {
        done(currentRequest.abortedByPause ? 'ok' : 'empty');
        return;
      }
      const ids = new Set(works.value.map((work) => work.id));
      const next = result.items.filter((work) => {
        if (ids.has(work.id)) return false;
        ids.add(work.id);
        return true;
      });
      additions.value = [...additions.value, ...next];
      page++;
      exhausted = result.items.length === 0 || works.value.length >= result.total;
      captureSnapshot(first);
      done(exhausted ? 'empty' : 'ok');
    } catch {
      done(
        currentRequest.abortedByPause
          ? 'ok'
          : currentRequest.controller.signal.aborted
            ? 'empty'
            : 'error',
      );
    } finally {
      if (activeRequest === currentRequest) activeRequest = null;
    }
  };

  return {
    works,
    total,
    hasMultiplePages,
    hasRetained,
    showInitialLoading,
    isRefreshing,
    revision,
    loadMore,
    pause,
    resume,
  };
};
