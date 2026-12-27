import type { MaybeRefOrGetter } from 'vue';

import type { PublicTagItem } from '@moelian/contracts/public';

export const PUBLIC_TAGS_CACHE_TTL_MS = 3 * 60 * 1000;

const publicTagsFetchedAt = new WeakMap<object, number>();

const fetchPublicTags = async (nuxtApp?: object) => {
  const tags = await usePublicApi().tags.listAll();
  if (nuxtApp) {
    publicTagsFetchedAt.set(nuxtApp, performance.now());
  }
  return tags;
};

export const usePublicTags = (options?: { enabled?: MaybeRefOrGetter<boolean> }) =>
  useAsyncData('public-tags', (nuxtApp) => fetchPublicTags(nuxtApp), {
    lazy: true,
    getCachedData: (key, nuxtApp, context) => {
      if (context.cause === 'refresh:manual' || context.cause === 'refresh:hook') {
        return undefined;
      }
      const cached = nuxtApp.payload.data[key] as Array<PublicTagItem> | undefined;
      if (cached === undefined) {
        return undefined;
      }
      const fetchedAt = publicTagsFetchedAt.get(nuxtApp);
      if (fetchedAt === undefined) {
        // SSR payload 水合首次命中缓存时起算客户端 TTL，避免首跳失效或永不过期。
        publicTagsFetchedAt.set(nuxtApp, performance.now());
        return cached;
      }
      if (performance.now() - fetchedAt > PUBLIC_TAGS_CACHE_TTL_MS) {
        return undefined;
      }
      return cached;
    },
    ...(options?.enabled !== undefined ? { enabled: options.enabled } : {}),
  });
