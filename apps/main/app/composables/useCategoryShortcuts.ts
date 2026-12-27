import type { PublicTagItem } from '@moelian/contracts/public';

const storageKey = 'moelian-category-shortcuts';

export const useCategoryShortcuts = (categories: Readonly<Ref<Array<PublicTagItem>>>) => {
  // 多书架 KeepAlive 并存时共享同一份快捷分类状态，防止后切回页以陈旧内存覆盖 localStorage。
  const ready = useState<boolean>('category-shortcuts-ready', () => false);
  const savedIds = useState<Array<number> | null>('category-shortcuts-saved-ids', () => null);
  const categoriesById = computed(() => new Map(categories.value.map((tag) => [tag.id, tag])));
  const shortcuts = computed(() => {
    const ids = savedIds.value ?? categories.value.slice(0, 5).map((tag) => tag.id);
    return ids.flatMap((id) => {
      const category = categoriesById.value.get(id);
      return category ? [category] : [];
    });
  });
  const visibleIds = computed(() => shortcuts.value.map((tag) => tag.id));

  const restore = () => {
    if (ready.value) return;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const state: unknown = JSON.parse(raw);
        if (
          typeof state === 'object' &&
          state !== null &&
          'ids' in state &&
          Array.isArray(state.ids)
        ) {
          savedIds.value = [
            ...new Set<number>(state.ids.filter((id): id is number => Number.isSafeInteger(id))),
          ];
        }
      }
    } catch {
      // 浏览器禁用存储或旧数据损坏时，仍可在当前页面使用快捷分类。
    } finally {
      ready.value = true;
    }
  };

  const save = () => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ ids: visibleIds.value }));
    } catch {
      // 当前页面的选择已经更新，存储失败不影响浏览。
    }
  };

  const toggle = (id: number) => {
    if (!categoriesById.value.has(id)) return;
    const ids = visibleIds.value;
    savedIds.value = ids.includes(id) ? ids.filter((item) => item !== id) : [id, ...ids];
    save();
  };

  return { ready, shortcuts, visibleIds, restore, toggle };
};
