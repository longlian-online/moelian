import type { PublicWorkSuggestion } from '@moelian/contracts/public';

export type SearchSuggestion = PublicWorkSuggestion;
type SearchRequest = (key: string, signal: AbortSignal) => Promise<Array<SearchSuggestion>>;
type RecommendationRequest = (signal: AbortSignal) => Promise<Array<SearchSuggestion>>;

export interface RecommendationCache {
  items: Array<SearchSuggestion> | undefined;
  expireAt: number;
  inflight: Promise<Array<SearchSuggestion>> | undefined;
}

const RECOMMENDATION_TTL_MS = 300_000;
const RECOMMENDATION_LIMIT = 5;

const createRecommendationCache = (): RecommendationCache => ({
  items: undefined,
  expireAt: -Infinity,
  inflight: undefined,
});

// 缓存含不可序列化的 inflight Promise，按 NuxtApp 实例存于 WeakMap，无 Nuxt 实例单测则回退局部缓存。
const clientCacheByNuxtApp = new WeakMap<object, RecommendationCache>();
let fallbackClientCache = createRecommendationCache();

export const resetSearchRecommendationCache = () => {
  fallbackClientCache = createRecommendationCache();
  const nuxtApp = tryUseNuxtApp();
  if (nuxtApp) {
    clientCacheByNuxtApp.delete(nuxtApp);
  }
};

const resolveSharedClientCache = (): RecommendationCache => {
  const nuxtApp = tryUseNuxtApp();
  if (!nuxtApp) {
    return fallbackClientCache;
  }
  const existing = clientCacheByNuxtApp.get(nuxtApp);
  if (existing) {
    return existing;
  }
  const created = createRecommendationCache();
  clientCacheByNuxtApp.set(nuxtApp, created);
  return created;
};

const defaultSearchRequest: SearchRequest = (key, signal) =>
  usePublicApi().works.suggest({ query: { key } }, { signal });

const defaultRecommendationRequest: RecommendationRequest = async (signal) => {
  const popularWorks = await usePublicApi().works.popular(
    { query: { limit: RECOMMENDATION_LIMIT } },
    { signal },
  );
  return popularWorks.map(({ id, title, author, group, coverUrl, contentType }) => ({
    id,
    title,
    author,
    group,
    coverUrl,
    contentType,
  }));
};

export const useSearchSuggestions = (
  input: Readonly<Ref<string | null | undefined>>,
  request: SearchRequest = defaultSearchRequest,
  recommend: RecommendationRequest = defaultRecommendationRequest,
  options: { debounceMs?: number; cache?: RecommendationCache } = {},
) => {
  const debounceMs = options.debounceMs ?? 150;
  const cache =
    options.cache ??
    (recommend === defaultRecommendationRequest && import.meta.client
      ? resolveSharedClientCache()
      : createRecommendationCache());

  const focused = ref(false);
  const composing = ref(false);
  const dismissed = ref(false);
  const refreshTrigger = ref(0);
  const settled = shallowRef<{ query: string; items: Array<SearchSuggestion> }>({
    query: '',
    items: [],
  });
  const items = computed(() => settled.value.items);
  const pending = ref(false);
  const failed = ref(false);
  const activeIndex = ref(-1);
  const isRecommendation = computed(() => (input.value ?? '').trim().length === 0);
  const settledQuery = computed(() =>
    composing.value || isRecommendation.value ? '' : settled.value.query,
  );

  let lastMode: 'recommend' | 'search' | undefined;
  let lastQueriedKey: string | undefined;
  let suppressNextOpen = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | undefined;
  let revision = 0;

  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
    controller?.abort();
    controller = undefined;
    revision++;
  };

  const loadRecommendations = () => {
    if (cache.items && performance.now() < cache.expireAt) {
      return Promise.resolve(cache.items);
    }
    if (!cache.inflight) {
      const requestController = new AbortController();
      cache.inflight = recommend(requestController.signal)
        .then((result) => {
          cache.items = result;
          cache.expireAt = performance.now() + RECOMMENDATION_TTL_MS;
          return result;
        })
        .finally(() => {
          cache.inflight = undefined;
        });
    }
    return cache.inflight;
  };

  const reopen = () => {
    // 选择作品后 DOM 焦点可能仍在输入框，不能只依赖新的 focus 事件。
    suppressNextOpen = false;
    focused.value = true;
    dismissed.value = false;
    if (isRecommendation.value && !cache.inflight && performance.now() >= cache.expireAt) {
      refreshTrigger.value++;
    }
  };

  const close = () => {
    dismissed.value = true;
    activeIndex.value = -1;
  };

  const clear = () => {
    cancel();
    suppressNextOpen = true;
    dismissed.value = true;
    settled.value = { query: '', items: [] };
    activeIndex.value = -1;
    pending.value = false;
    failed.value = false;
    lastMode = undefined;
    lastQueriedKey = undefined;
  };

  watch([input, focused, composing, refreshTrigger], () => {
    const key = (input.value ?? '').trim();

    if (suppressNextOpen && key.length === 0) {
      cancel();
      settled.value = {
        query: '',
        items: performance.now() < cache.expireAt ? (cache.items ?? []) : [],
      };
      activeIndex.value = -1;
      pending.value = false;
      failed.value = false;
      dismissed.value = true;
      lastMode = 'recommend';
      lastQueriedKey = undefined;
      return;
    }
    suppressNextOpen = false;

    if (!focused.value || composing.value || key.length > 100) {
      if (pending.value) lastQueriedKey = undefined;
      cancel();
      pending.value = false;
      failed.value = false;
      activeIndex.value = -1;
      if (!focused.value) {
        dismissed.value = false;
        lastQueriedKey = undefined;
      }
      return;
    }

    dismissed.value = false;

    if (key.length === 0) {
      if (lastMode === 'recommend' && pending.value && cache.inflight) {
        return;
      }
      cancel();
      activeIndex.value = -1;
      failed.value = false;
      lastMode = 'recommend';
      lastQueriedKey = undefined;
      if (cache.items && performance.now() < cache.expireAt) {
        settled.value = { query: '', items: cache.items };
        pending.value = false;
        return;
      }
      settled.value = { query: '', items: [] };
      pending.value = true;
      const current = revision;
      void (async () => {
        try {
          const result = await loadRecommendations();
          if (revision === current) settled.value = { query: '', items: result };
        } catch {
          if (revision === current) failed.value = true;
        } finally {
          if (revision === current) pending.value = false;
        }
      })();
      return;
    }

    // 仅增删首尾空格不重复请求也不清空列表。
    if (lastMode === 'search' && lastQueriedKey === key) {
      return;
    }

    cancel();
    settled.value = { query: '', items: [] };
    activeIndex.value = -1;
    failed.value = false;
    pending.value = true;
    lastMode = 'search';
    lastQueriedKey = key;
    const current = revision;

    const runSearch = async () => {
      controller = new AbortController();
      try {
        const result = await request(key, controller.signal);
        if (revision === current) settled.value = { query: key, items: result };
      } catch {
        if (revision === current) {
          failed.value = true;
          settled.value = { query: '', items: [] };
          lastQueriedKey = undefined;
        }
      } finally {
        if (revision === current) pending.value = false;
      }
    };

    if (debounceMs > 0) {
      timer = setTimeout(() => {
        timer = undefined;
        void runSearch();
      }, debounceMs);
    } else {
      void runSearch();
    }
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

  onScopeDispose(cancel);

  return {
    focused,
    isRecommendation,
    composing,
    items,
    settledQuery,
    pending,
    failed,
    activeIndex,
    open,
    close,
    clear,
    reopen,
    move,
  };
};
