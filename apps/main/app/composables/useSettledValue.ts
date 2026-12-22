import type { ComputedRef, Ref } from 'vue';

export const useSettledValue = <T>(
  source: () => T,
  frozen: Ref<boolean> | ((current: T) => boolean),
): ComputedRef<T> => {
  const displayed = shallowRef<{ current: T }>({ current: source() });
  watchEffect(() => {
    const isFrozen = typeof frozen === 'function' ? frozen(displayed.value.current) : frozen.value;
    if (isFrozen) return;
    displayed.value = { current: source() };
  });
  return computed(() => displayed.value.current);
};
