import type { WorkSuggestRes } from '#shared/dto/web/work';
import type { ApiResponse } from '#shared/types/api';

export type SearchSuggestion = WorkSuggestRes[number];
type SearchRequest = (key: string, signal: AbortSignal) => Promise<Array<SearchSuggestion>>;

export const useSearchSuggestions = (
  input: Readonly<Ref<string | null | undefined>>,
  request: SearchRequest = async (key, signal) => {
    const response = await $fetch<ApiResponse<Array<SearchSuggestion>>>('/api/web/work/suggest', {
      query: { key },
      signal,
    });
    if (response.code !== 0 || !response.data) throw new Error('联想加载失败');
    return response.data;
  },
  recommend: (signal: AbortSignal) => Promise<Array<SearchSuggestion>> = async (signal) => {
    const response = await $fetch<ApiResponse<Array<SearchSuggestion>>>(
      '/api/web/work/search-recommendations',
      { signal },
    );
    if (response.code !== 0 || !response.data) throw new Error('推荐加载失败');
    return response.data;
  },
) => {
  const focused = ref(false);
  const composing = ref(false);
  const dismissed = ref(false);
  const refreshTrigger = ref(0);
  const items = ref<Array<SearchSuggestion>>([]);
  const pending = ref(false);
  const failed = ref(false);
  const activeIndex = ref(-1);
  const isRecommendation = computed(() => !(input.value ?? '').trim());
  let recommendations: Array<SearchSuggestion> | undefined;
  let recommendationsExpireAt = 0;
  let preload: Promise<Array<SearchSuggestion>> | undefined;
  const preloadController = new AbortController();
  const loadRecommendations = () => {
    if (recommendations && Date.now() < recommendationsExpireAt) {
      return Promise.resolve(recommendations);
    }
    preload ??= recommend(preloadController.signal)
      .then((result) => {
        recommendations = result;
        recommendationsExpireAt = Date.now() + 300_000;
        return result;
      })
      .finally(() => {
        preload = undefined;
      });
    return preload;
  };
  const prefetch = () => {
    void loadRecommendations().catch(() => {});
  };
  let controller: AbortController | undefined;
  let revision = 0;
  const cancel = () => {
    controller?.abort();
    revision++;
  };
  const reopen = () => {
    // 选择作品后 DOM 焦点可能仍在输入框，不能只依赖新的 focus 事件。
    focused.value = true;
    dismissed.value = false;
    if (isRecommendation.value && Date.now() >= recommendationsExpireAt) {
      refreshTrigger.value++;
    }
  };
  const close = () => {
    dismissed.value = true;
    activeIndex.value = -1;
  };
  watch([input, focused, composing, refreshTrigger], () => {
    cancel();
    items.value =
      isRecommendation.value && Date.now() < recommendationsExpireAt ? (recommendations ?? []) : [];
    activeIndex.value = -1;
    pending.value = false;
    failed.value = false;
    dismissed.value = false;
    const key = (input.value ?? '').trim();
    if (!focused.value || composing.value || key.length > 100) return;
    pending.value = true;
    const current = revision;
    void (async () => {
      controller = new AbortController();
      try {
        const result = key ? await request(key, controller.signal) : await loadRecommendations();
        if (revision === current) items.value = result;
      } catch {
        if (revision === current) failed.value = true;
      } finally {
        if (revision === current) pending.value = false;
      }
    })();
  });
  const open = computed(
    () =>
      focused.value &&
      !composing.value &&
      !dismissed.value &&
      (input.value ?? '').trim().length <= 100,
  );
  const move = (direction: number) => {
    if (!items.value.length) return;
    dismissed.value = false;
    activeIndex.value =
      activeIndex.value < 0
        ? direction > 0
          ? 0
          : items.value.length - 1
        : (activeIndex.value + direction + items.value.length) % items.value.length;
  };
  onScopeDispose(() => {
    cancel();
    preloadController.abort();
  });
  return {
    focused,
    prefetch,
    isRecommendation,
    composing,
    items,
    pending,
    failed,
    activeIndex,
    open,
    close,
    reopen,
    move,
  };
};
