import { computed, onBeforeUnmount, ref, toValue, watch } from 'vue';
import type { MaybeRefOrGetter, Ref } from 'vue';

import type { ImageLoadEntry } from './preload-scheduler';

export interface UseAttachedReaderImageOptions {
  slotRef: Ref<HTMLDivElement | null>;
  mounted: MaybeRefOrGetter<boolean>;
  state: MaybeRefOrGetter<Readonly<ImageLoadEntry>>;
  imageElement: MaybeRefOrGetter<HTMLImageElement | undefined>;
  alt: MaybeRefOrGetter<string>;
  getClassName: (shouldFadeIn: boolean) => string;
}

export const useAttachedReaderImage = (options: UseAttachedReaderImageOptions) => {
  let attachedElement: HTMLImageElement | null = null;
  let wasReadyOnMount = toValue(options.mounted) && toValue(options.state).status === 'ready';
  const shouldFadeIn = ref(false);

  const isReady = computed(
    () => toValue(options.mounted) && toValue(options.state).status === 'ready',
  );
  const imgClassName = computed(() => options.getClassName(shouldFadeIn.value));

  const detachAttachedElement = () => {
    const slot = options.slotRef.value;
    if (attachedElement && slot && attachedElement.parentNode === slot) {
      slot.removeChild(attachedElement);
    }
    attachedElement = null;
  };

  const syncAttachedElement = () => {
    const slot = options.slotRef.value;
    const nextElement = toValue(options.imageElement);
    if (!slot || !isReady.value || !nextElement) {
      detachAttachedElement();
      return;
    }

    nextElement.alt = toValue(options.alt);
    nextElement.draggable = false;
    nextElement.className = imgClassName.value;

    if (attachedElement !== nextElement || nextElement.parentNode !== slot) {
      detachAttachedElement();
      slot.replaceChildren(nextElement);
      attachedElement = nextElement;
    }
  };

  watch(
    () => toValue(options.mounted),
    (mounted, previous) => {
      if (mounted && !previous) {
        wasReadyOnMount = toValue(options.state).status === 'ready';
        shouldFadeIn.value = false;
      } else if (!mounted && previous) {
        wasReadyOnMount = false;
        shouldFadeIn.value = false;
        detachAttachedElement();
      }
    },
  );

  watch(
    () => {
      const currentState = toValue(options.state);
      return [currentState.status, currentState.instant, toValue(options.mounted)] as const;
    },
    ([status, instant, mounted], previous) => {
      if (!mounted || status !== 'ready') {
        if (status !== 'ready') {
          wasReadyOnMount = false;
        }
        shouldFadeIn.value = false;
        return;
      }
      const previousStatus = previous?.[0];
      if (previousStatus !== 'ready') {
        shouldFadeIn.value = !wasReadyOnMount && !instant;
      }
    },
    { immediate: true },
  );

  watch(
    () =>
      [
        isReady.value,
        toValue(options.imageElement),
        toValue(options.alt),
        imgClassName.value,
        options.slotRef.value,
      ] as const,
    syncAttachedElement,
    { flush: 'post', immediate: true },
  );

  onBeforeUnmount(detachAttachedElement);

  return {
    isReady,
    imgClassName,
  };
};
