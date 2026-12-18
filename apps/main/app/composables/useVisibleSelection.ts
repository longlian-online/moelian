export const useVisibleSelection = (
  visibleIds: Readonly<Ref<Array<number>>>,
  disabled?: Readonly<Ref<boolean>>,
) => {
  const rawSelectedIds = ref<Set<number>>(new Set());

  const visibleIdSet = computed(() => new Set(visibleIds.value));

  const selectedIds = computed<Set<number>>(() => {
    if (disabled?.value) return new Set();
    const visible = visibleIdSet.value;
    const next = new Set<number>();
    for (const id of rawSelectedIds.value) {
      if (visible.has(id)) {
        next.add(id);
      }
    }
    return next;
  });

  const allSelected = computed(
    () =>
      !disabled?.value &&
      visibleIds.value.length > 0 &&
      visibleIds.value.every((id) => selectedIds.value.has(id)),
  );

  const toggle = (id: number) => {
    if (disabled?.value || !visibleIdSet.value.has(id)) return;
    const next = new Set(selectedIds.value);
    if (next.has(id)) {
      next.delete(id);
    } else {
      next.add(id);
    }
    rawSelectedIds.value = next;
  };

  const toggleAll = () => {
    if (disabled?.value) return;
    rawSelectedIds.value = allSelected.value ? new Set() : new Set(visibleIds.value);
  };

  const clear = () => {
    if (rawSelectedIds.value.size > 0) {
      rawSelectedIds.value = new Set();
    }
  };

  return {
    selectedIds,
    allSelected,
    toggle,
    toggleAll,
    clear,
  };
};
