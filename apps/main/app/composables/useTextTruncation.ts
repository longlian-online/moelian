import { onWatcherCleanup } from 'vue';

export const useTextTruncation = (
  elementRef: Ref<HTMLElement | null>,
  enabled: MaybeRefOrGetter<boolean>,
  sourceText: MaybeRefOrGetter<string | undefined>,
): Ref<boolean> => {
  const truncated = ref(false);

  const sync = () => {
    const element = elementRef.value;
    if (!toValue(enabled) || !element) {
      truncated.value = false;
      return;
    }
    truncated.value = element.scrollHeight > element.clientHeight + 1;
  };

  onMounted(() => {
    watch(
      [elementRef, () => toValue(enabled), () => toValue(sourceText)],
      ([element, isEnabled]) => {
        sync();
        if (!element || !isEnabled) return;
        const state = { cancelled: false };
        if (typeof ResizeObserver !== 'undefined') {
          const observer = new ResizeObserver(sync);
          observer.observe(element);
          onWatcherCleanup(() => observer.disconnect());
        }
        void (async () => {
          try {
            await document.fonts.ready;
            if (!state.cancelled) sync();
          } catch {
            // pass
          }
        })();
        onWatcherCleanup(() => {
          state.cancelled = true;
        });
      },
      { immediate: true, flush: 'post' },
    );
  });

  return truncated;
};
