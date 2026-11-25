import { computed, ref, type Ref } from 'vue';
import type { TagWebItem } from '~/shared/dto/web';

const storageKey = 'moelian-category-shortcuts';

export function useCategoryShortcuts(categories: Readonly<Ref<TagWebItem[]>>) {
	const ready = ref(false);
	const savedIds = ref<number[] | null>(null);
	const categoriesById = computed(() => new Map(categories.value.map((tag) => [tag.id, tag])));
	const shortcuts = computed(() => {
		const ids = savedIds.value ?? categories.value.slice(0, 5).map((tag) => tag.id);
		return ids.flatMap((id) => {
			const category = categoriesById.value.get(id);
			return category ? [category] : [];
		});
	});
	const visibleIds = computed(() => shortcuts.value.map((tag) => tag.id));

	function restore() {
		try {
			const raw = localStorage.getItem(storageKey);
			if (raw) {
				const state = JSON.parse(raw);
				if (Array.isArray(state?.ids)) {
					savedIds.value = [...new Set<number>(state.ids.filter(Number.isSafeInteger))];
				}
			}
		} catch {
			// 浏览器禁用存储或旧数据损坏时，仍可在当前页面使用快捷分类。
		} finally {
			ready.value = true;
		}
	}

	function save() {
		try {
			localStorage.setItem(storageKey, JSON.stringify({ ids: visibleIds.value }));
		} catch {
			// 当前页面的选择已经更新，存储失败不影响浏览。
		}
	}

	function toggle(id: number) {
		if (!categoriesById.value.has(id)) return;
		const ids = visibleIds.value;
		savedIds.value = ids.includes(id) ? ids.filter((item) => item !== id) : [id, ...ids];
		save();
	}

	return { ready, shortcuts, visibleIds, restore, toggle };
}
