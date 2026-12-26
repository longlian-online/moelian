import {
  readBrowserNetworkHint,
  resolvePreloadPolicy,
  subscribeBrowserNetworkChange,
} from '~/lib/reader/preload-policy';
import type { NetworkConnectionHint, ReaderPreloadPolicy } from '~/lib/reader/preload-policy';

export const useReaderPreloadPolicy = (): ComputedRef<ReaderPreloadPolicy> => {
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
