import type { InjectionKey, MaybeRefOrGetter, Ref, ShallowRef } from 'vue';

export type GlobalTooltipLocation =
  | 'top'
  | 'bottom'
  | 'left'
  | 'right'
  | 'start'
  | 'end'
  | 'center';

export interface GlobalTooltipController {
  visible: Ref<boolean>;
  target: ShallowRef<HTMLElement | null>;
  text: Ref<string>;
  location: Ref<GlobalTooltipLocation>;
  isEnabled: ComputedRef<boolean>;
  show: (
    ownerKey: string,
    targetEl: HTMLElement,
    text: string | undefined,
    location?: GlobalTooltipLocation,
  ) => void;
  hide: (targetEl?: HTMLElement) => void;
  hideByOwner: (ownerKey: string) => void;
}

const HOVER_CAPABILITY_MEDIA_QUERY = '(hover: hover)';
const GLOBAL_TOOLTIP_KEY: InjectionKey<GlobalTooltipController> = Symbol('global-tooltip');

const createHoverCapabilityRef = (): Ref<boolean> => {
  const canHover = ref(false);
  if (import.meta.client && typeof window.matchMedia === 'function') {
    const media = window.matchMedia(HOVER_CAPABILITY_MEDIA_QUERY);
    const syncHover = () => {
      canHover.value = media.matches;
    };
    syncHover();
    media.addEventListener('change', syncHover);
    onScopeDispose(() => {
      media.removeEventListener('change', syncHover);
    });
  }
  return canHover;
};

export const provideGlobalTooltip = (options?: {
  isEnabled?: MaybeRefOrGetter<boolean>;
  routeKey?: MaybeRefOrGetter<string>;
}): GlobalTooltipController => {
  const canHover = options?.isEnabled === undefined ? createHoverCapabilityRef() : null;
  const mobileSource = options?.isEnabled === undefined ? useDevice().isMobile : null;
  const isEnabled = computed(() =>
    options?.isEnabled !== undefined
      ? toValue(options.isEnabled)
      : Boolean(canHover?.value && !mobileSource?.value),
  );
  const routeKeySource = options?.routeKey ?? (() => useRoute().fullPath);

  const visible = ref(false);
  const target = shallowRef<HTMLElement | null>(null);
  const text = ref('');
  const location = ref<GlobalTooltipLocation>('bottom');
  let activeOwnerKey: string | null = null;

  const clear = () => {
    visible.value = false;
    target.value = null;
    text.value = '';
    activeOwnerKey = null;
  };

  const show: GlobalTooltipController['show'] = (
    ownerKey,
    targetEl,
    rawText,
    nextLocation = 'bottom',
  ) => {
    const normalizedText = rawText?.trim();
    if (!isEnabled.value || !normalizedText) {
      if (target.value === targetEl) {
        clear();
      }
      return;
    }
    activeOwnerKey = ownerKey;
    target.value = targetEl;
    text.value = normalizedText;
    location.value = nextLocation;
    visible.value = true;
  };

  const hide: GlobalTooltipController['hide'] = (targetEl) => {
    if (targetEl !== undefined && target.value !== targetEl) return;
    clear();
  };

  const hideByOwner: GlobalTooltipController['hideByOwner'] = (ownerKey) => {
    if (activeOwnerKey !== ownerKey) return;
    clear();
  };

  watch([isEnabled, () => toValue(routeKeySource)], ([enabled, nextRoute], [, prevRoute]) => {
    if (!enabled || nextRoute !== prevRoute) {
      clear();
    }
  });

  watch(visible, (open) => {
    if (!open) {
      target.value = null;
      text.value = '';
      activeOwnerKey = null;
    }
  });

  const controller: GlobalTooltipController = {
    visible,
    target,
    text,
    location,
    isEnabled,
    show,
    hide,
    hideByOwner,
  };

  provide(GLOBAL_TOOLTIP_KEY, controller);
  return controller;
};

export const useGlobalTooltip = () => {
  const controller = inject(GLOBAL_TOOLTIP_KEY, null);
  const { copyText } = useClipboard();
  const ownerKey = useId();

  onBeforeUnmount(() => {
    controller?.hideByOwner(ownerKey);
  });

  const showTooltip = (
    event: PointerEvent | FocusEvent,
    text: string | undefined,
    location: GlobalTooltipLocation = 'bottom',
  ) => {
    if (!controller) return;
    if ('pointerType' in event && event.pointerType === 'touch') return;
    const targetEl = event.currentTarget;
    if (targetEl instanceof HTMLElement) {
      controller.show(ownerKey, targetEl, text, location);
    }
  };

  const hideTooltip = (event: PointerEvent | FocusEvent) => {
    if (!controller) return;
    const targetEl = event.currentTarget;
    if (targetEl instanceof HTMLElement) {
      controller.hide(targetEl);
    }
  };

  const tooltipListeners = (
    text: string | undefined,
    options?: {
      location?: GlobalTooltipLocation;
      copy?: string | undefined;
    },
  ) => {
    const location = options?.location ?? 'bottom';
    const copyValue = options?.copy;
    return {
      onPointerenter: (event: PointerEvent) => showTooltip(event, text, location),
      onPointerleave: (event: PointerEvent) => hideTooltip(event),
      onFocusin: (event: FocusEvent) => showTooltip(event, text, location),
      onFocusout: (event: FocusEvent) => hideTooltip(event),
      ...(copyValue !== undefined
        ? {
            onContextmenu: (event: MouseEvent) => {
              event.preventDefault();
              event.stopPropagation();
              if (copyValue.length > 0) {
                void copyText(copyValue);
              }
            },
          }
        : {}),
    };
  };

  return {
    showTooltip,
    hideTooltip,
    tooltipListeners,
  };
};
