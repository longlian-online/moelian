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
      ([element, isEnabled], _, onCleanup) => {
        sync();
        if (!element || !isEnabled) return;
        const abortController = new AbortController();
        if (typeof ResizeObserver !== 'undefined') {
          const observer = new ResizeObserver(sync);
          observer.observe(element);
          onCleanup(() => observer.disconnect());
        }
        void (async () => {
          try {
            await document.fonts.ready;
            if (!abortController.signal.aborted) sync();
          } catch {
            // pass
          }
        })();
        onCleanup(() => {
          abortController.abort();
        });
      },
      { immediate: true, flush: 'post' },
    );
  });

  return truncated;
};
