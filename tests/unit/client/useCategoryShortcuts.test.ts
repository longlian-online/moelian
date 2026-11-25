// @vitest-environment happy-dom

import { beforeEach, describe, expect, it } from 'vitest';
import { ref } from 'vue';
import { useCategoryShortcuts } from '~/composables/useCategoryShortcuts';
import type { TagWebItem } from '~/shared/dto/web';

const categories: TagWebItem[] = [1, 2, 3, 4, 5, 6].map((id) => ({
	id,
	content: `分类 ${id}`,
	cover: null,
}));

describe('移动端分类快捷入口', () => {
	beforeEach(() => localStorage.clear());

	it('首次打开时展示前五个分类', () => {
		const shortcuts = useCategoryShortcuts(ref(categories));
		shortcuts.restore();
		expect(shortcuts.visibleIds.value).toEqual([1, 2, 3, 4, 5]);
	});

	it('最新添加的分类排在前面，切换书架时恢复该顺序', () => {
		const shortcuts = useCategoryShortcuts(ref(categories));
		shortcuts.restore();
		shortcuts.toggle(2);
		shortcuts.toggle(6);
		expect(shortcuts.visibleIds.value).toEqual([6, 1, 3, 4, 5]);
		shortcuts.toggle(2);

		const restored = useCategoryShortcuts(ref(categories));
		restored.restore();
		expect(restored.visibleIds.value).toEqual([2, 6, 1, 3, 4, 5]);
	});

	it('可以移除全部普通快捷分类并保留该设置', () => {
		const shortcuts = useCategoryShortcuts(ref(categories.slice(0, 2)));
		shortcuts.restore();
		shortcuts.toggle(1);
		shortcuts.toggle(2);

		const restored = useCategoryShortcuts(ref(categories));
		restored.restore();
		expect(restored.visibleIds.value).toEqual([]);
	});

	it('已下架或改名的分类按当前数据解析', () => {
		const data = ref(categories);
		const shortcuts = useCategoryShortcuts(data);
		shortcuts.restore();
		data.value = [{ ...categories[1], content: '校园' }, categories[2]];
		expect(shortcuts.shortcuts.value.map((category) => category.content)).toEqual(['校园', '分类 3']);
		data.value = [categories[2]];
		expect(shortcuts.visibleIds.value).toEqual([3]);
	});

	it('兼容上一版保存的快捷分类，选择项由当前路由管理', () => {
		localStorage.setItem('moelian-category-shortcuts', JSON.stringify({ ids: [3, 1], activeId: 3 }));
		const shortcuts = useCategoryShortcuts(ref(categories));
		shortcuts.restore();
		shortcuts.toggle(5);
		expect(JSON.parse(localStorage.getItem('moelian-category-shortcuts') ?? '{}')).toEqual({ ids: [5, 3, 1] });
	});
});
