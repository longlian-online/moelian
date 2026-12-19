import type { PublicWorkListOutput, PublicWorkSummary } from '@moelian/contracts/public';
import type { WorkLoadEvent } from '~/types/work-pagination';

export const useWorkPagination = (options: {
  firstPage: MaybeRefOrGetter<PublicWorkListOutput | null | undefined>;
  resetKey: MaybeRefOrGetter<unknown>;
  pending?: MaybeRefOrGetter<boolean>;
  requestPage: (page: number, signal: AbortSignal) => Promise<PublicWorkListOutput>;
}) => {
  const additions = shallowRef<Array<PublicWorkSummary>>([]);
  const revision = ref(0);
  let page = 1;
  let exhausted = false;
  let request: AbortController | null = null;
  const works = computed(() => [...(toValue(options.firstPage)?.items ?? []), ...additions.value]);
  const reset = () => {
    request?.abort();
    request = null;
    additions.value = [];
    page = 1;
    exhausted = false;
    revision.value++;
  };
  watch([() => toValue(options.firstPage), () => toValue(options.resetKey)], reset, {
    flush: 'sync',
  });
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
      done(exhausted ? 'empty' : 'ok');
    } catch {
      done(controller.signal.aborted ? 'empty' : 'error');
    } finally {
      if (request === controller) request = null;
    }
  };
  return { works, revision, loadMore };
};
