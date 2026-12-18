import {
  readBrowserNetworkHint,
  resolvePreloadPolicy,
  subscribeBrowserNetworkChange,
} from '~/lib/manga/preload-policy';
import type { MangaPreloadPolicy, NetworkConnectionHint } from '~/lib/manga/preload-policy';

export const useMangaPreloadPolicy = (): ComputedRef<MangaPreloadPolicy> => {
  const { isMobile } = useDevice();
  const networkHint = ref<NetworkConnectionHint>(
    import.meta.client ? readBrowserNetworkHint() : {},
  );
  let unsubscribe: (() => void) | null = null;

  const syncNetworkHint = () => {
    networkHint.value = readBrowserNetworkHint();
  };

  onMounted(() => {
    syncNetworkHint();
    unsubscribe = subscribeBrowserNetworkChange(syncNetworkHint);
  });

  onBeforeUnmount(() => {
    unsubscribe?.();
    unsubscribe = null;
  });

  return computed(() => resolvePreloadPolicy(isMobile.value, networkHint.value));
};
