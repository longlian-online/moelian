import type { MaybeRefOrGetter } from 'vue';

const fetchPublicTags = () => usePublicApi().tags.listAll();

export const usePublicTags = (options?: { enabled?: MaybeRefOrGetter<boolean> }) =>
  useAsyncData('public-tags', fetchPublicTags, {
    lazy: true,
    ...(options?.enabled !== undefined ? { enabled: options.enabled } : {}),
  });
