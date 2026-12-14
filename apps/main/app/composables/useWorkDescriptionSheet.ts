import type { InjectionKey, MaybeRefOrGetter, Ref, ShallowRef } from 'vue';

interface WorkDescriptionSheetPayload {
  ownerKey: string;
  title?: string;
  description: string;
  triggerEl?: HTMLElement | null;
}

interface WorkDescriptionSheetController {
  visible: Ref<boolean>;
  activeOwnerKey: Ref<string | null>;
  title: Ref<string>;
  description: Ref<string>;
  returnFocusTo: ShallowRef<HTMLElement | null>;
  open: (payload: WorkDescriptionSheetPayload) => void;
  close: (ownerKey?: string) => void;
}

const WORK_DESCRIPTION_SHEET_KEY: InjectionKey<WorkDescriptionSheetController> =
  Symbol('work-description-sheet');

const createWorkDescriptionSheetController = (): WorkDescriptionSheetController => {
  const visible = ref(false);
  const activeOwnerKey = ref<string | null>(null);
  const title = ref('');
  const description = ref('');
  const returnFocusTo = shallowRef<HTMLElement | null>(null);

  watch(visible, (open) => {
    if (!open) {
      activeOwnerKey.value = null;
    }
  });

  const open = (payload: WorkDescriptionSheetPayload) => {
    activeOwnerKey.value = payload.ownerKey;
    title.value = payload.title ?? '';
    description.value = payload.description;
    returnFocusTo.value = payload.triggerEl ?? null;
    visible.value = true;
  };

  const close = (ownerKey?: string) => {
    if (ownerKey !== undefined && activeOwnerKey.value !== ownerKey) return;
    visible.value = false;
    activeOwnerKey.value = null;
  };

  return {
    visible,
    activeOwnerKey,
    title,
    description,
    returnFocusTo,
    open,
    close,
  };
};

export const provideWorkDescriptionSheet = (options?: {
  mobile?: MaybeRefOrGetter<boolean>;
  routeKey?: MaybeRefOrGetter<string>;
}): WorkDescriptionSheetController => {
  const controller = createWorkDescriptionSheetController();
  const mobileSource = options?.mobile ?? useDevice().isMobile;
  const routeKeySource = options?.routeKey ?? (() => useRoute().fullPath);

  watch(
    [() => toValue(mobileSource), () => toValue(routeKeySource)],
    ([mobile, next], [, prev]) => {
      if (!mobile || next !== prev) {
        controller.close();
      }
    },
  );

  provide(WORK_DESCRIPTION_SHEET_KEY, controller);
  return controller;
};

export const useWorkDescriptionPreview = (options: {
  elementRef: Ref<HTMLElement | null>;
  mobile: MaybeRefOrGetter<boolean>;
  sourceKey: MaybeRefOrGetter<string | number>;
  title: MaybeRefOrGetter<string | undefined>;
  description: MaybeRefOrGetter<string | undefined>;
}): {
  isTruncated: Ref<boolean>;
  isExpanded: ComputedRef<boolean>;
  openSheet: (triggerEl?: HTMLElement | null) => void;
} => {
  const controller = inject(WORK_DESCRIPTION_SHEET_KEY, null);
  const ownerKey = useId();
  const hasDescription = computed(() => Boolean(toValue(options.description)?.trim()));
  const isTruncated = useTextTruncation(
    options.elementRef,
    () => toValue(options.mobile) && hasDescription.value,
    options.description,
  );
  const isExpanded = computed(() =>
    Boolean(controller?.visible.value && controller.activeOwnerKey.value === ownerKey),
  );

  const openSheet = (triggerEl?: HTMLElement | null) => {
    const description = toValue(options.description);
    if (!controller || !toValue(options.mobile) || !description?.trim()) return;
    controller.open({
      ownerKey,
      title: toValue(options.title),
      description,
      triggerEl,
    });
  };

  watch(
    [() => toValue(options.mobile), () => toValue(options.sourceKey)],
    ([mobile, currentKey], [, prevKey]) => {
      if (!mobile || currentKey !== prevKey) {
        controller?.close(ownerKey);
      }
    },
  );

  onBeforeUnmount(() => {
    controller?.close(ownerKey);
  });

  return {
    isTruncated,
    isExpanded,
    openSheet,
  };
};
