import type { PublicWorkListOutput, PublicWorkSummary } from '@moelian/contracts/public';
import type { WorkLoadEvent } from '~/types/work-pagination';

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
  const retainedWorks = shallowRef<Array<PublicWorkSummary>>([]);
  const retainedTotal = ref(0);
  const hasRetained = ref(false);
  let page = 1;
  let exhausted = false;
  let request: AbortController | null = null;

  const isRetaining = computed(
    () =>
      Boolean(options.keepPreviousData) && hasRetained.value && Boolean(toValue(options.pending)),
  );

  const works = computed(() => {
    if (isRetaining.value) {
      return retainedWorks.value;
    }
    return [...(toValue(options.firstPage)?.items ?? []), ...additions.value];
  });

  const total = computed(() => {
    if (isRetaining.value) {
      return retainedTotal.value;
    }
    return toValue(options.firstPage)?.total ?? 0;
  });

  const captureSettled = (nextFirstPage: PublicWorkListOutput | null | undefined) => {
    if (!options.keepPreviousData || !nextFirstPage || toValue(options.clearPreviousWhen)) return;
    retainedWorks.value = [...nextFirstPage.items, ...additions.value];
    retainedTotal.value = nextFirstPage.total;
    hasRetained.value = true;
  };

  captureSettled(toValue(options.firstPage));

  const resetPagination = () => {
    request?.abort();
    request = null;
    additions.value = [];
    page = 1;
    exhausted = false;
    revision.value++;
  };

  watch(
    () => toValue(options.resetKey),
    () => {
      resetPagination();
    },
    { flush: 'sync' },
  );

  watch(
    () => toValue(options.firstPage),
    (nextFirstPage) => {
      resetPagination();
      captureSettled(nextFirstPage);
    },
    { flush: 'sync' },
  );

  if (options.clearPreviousWhen) {
    watch(
      () => Boolean(toValue(options.clearPreviousWhen)),
      (shouldClear) => {
        if (!shouldClear) return;
        retainedWorks.value = [];
        retainedTotal.value = 0;
        hasRetained.value = false;
      },
      { immediate: true, flush: 'sync' },
    );
  }

  onScopeDispose(() => {
    request?.abort();
  });

  const loadMore = async ({ done }: WorkLoadEvent) => {
    if (toValue(options.pending) || request) {
      done('ok');
      return;
    }
    const first = toValue(options.firstPage);
    if (!first || exhausted || works.value.length >= first.total) {
      done('empty');
      return;
    }
    const controller = new AbortController();
    request = controller;
    try {
      const result = await options.requestPage(page + 1, controller.signal);
      if (controller.signal.aborted || request !== controller) {
        done('empty');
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
      captureSettled(first);
      done(exhausted ? 'empty' : 'ok');
    } catch {
      done(controller.signal.aborted ? 'empty' : 'error');
    } finally {
      if (request === controller) request = null;
    }
  };

  return { works, total, hasRetained: readonly(hasRetained), revision, loadMore };
};
