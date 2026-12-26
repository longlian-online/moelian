import type { MaybeRefOrGetter } from 'vue';

import type { PublicTagItem } from '@moelian/contracts/public';

const fetchPublicTags = () => usePublicApi().tags.listAll();

export const usePublicTags = (options?: { enabled?: MaybeRefOrGetter<boolean> }) =>
  useAsyncData('public-tags', fetchPublicTags, {
    lazy: true,
    getCachedData: (key, nuxtApp, { cause }) => {
      if (cause === 'refresh:manual') return undefined;
      return (nuxtApp.payload.data[key] ?? nuxtApp.static.data[key]) as
        | Array<PublicTagItem>
        | undefined;
    },
    ...(options?.enabled !== undefined ? { enabled: options.enabled } : {}),
  });
