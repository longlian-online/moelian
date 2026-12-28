// @vitest-environment happy-dom

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import type { Ref } from 'vue';

import type { PublicTagItem } from '@moelian/contracts/public';
import { useCategoryShortcuts } from '~/composables/useCategoryShortcuts';

const nuxt = vi.hoisted(() => ({
  useState: vi.fn<(key: string, init: () => unknown) => Ref<unknown>>(),
}));
vi.mock('#app/composables/state', () => ({ useState: nuxt.useState }));

let stateStore: Map<string, Ref<unknown>>;

const resetNuxtState = () => {
  stateStore = new Map();
  nuxt.useState.mockReset().mockImplementation((key: string, init: () => unknown) => {
    let state = stateStore.get(key);
    if (!state) {
      state = ref(init());
      stateStore.set(key, state);
    }
    return state;
  });
};

const makeCategory = (id: number, name = `分类 ${id}`): PublicTagItem => ({
  id,
  kind: 'Genre',
  name,
  coverUrl: null,
  thumbnailUrl: null,
  workTotal: id,
});

const categories: Array<PublicTagItem> = [1, 2, 3, 4, 5, 6].map((id) => makeCategory(id));

describe('移动端分类快捷入口', () => {
  beforeEach(() => {
    localStorage.clear();
    resetNuxtState();
  });

  it('首次打开时展示前五个分类', () => {
    const shortcuts = useCategoryShortcuts(ref(categories));
    shortcuts.restore();
    expect(shortcuts.visibleIds.value).toEqual([1, 2, 3, 4, 5]);
  });

  it('最新添加的分类排在前面，刷新重进时恢复该顺序', () => {
    const shortcuts = useCategoryShortcuts(ref(categories));
    shortcuts.restore();
    shortcuts.toggle(2);
    shortcuts.toggle(6);
    expect(shortcuts.visibleIds.value).toEqual([6, 1, 3, 4, 5]);
    shortcuts.toggle(2);

    resetNuxtState();
    const restored = useCategoryShortcuts(ref(categories));
    restored.restore();
    expect(restored.visibleIds.value).toEqual([2, 6, 1, 3, 4, 5]);
  });

  it('可以移除全部普通快捷分类并保留该设置', () => {
    const shortcuts = useCategoryShortcuts(ref(categories.slice(0, 2)));
    shortcuts.restore();
    shortcuts.toggle(1);
    shortcuts.toggle(2);

    resetNuxtState();
    const restored = useCategoryShortcuts(ref(categories));
    restored.restore();
    expect(restored.visibleIds.value).toEqual([]);
  });

  it('已下架或改名的分类按当前数据解析', () => {
    const data = ref(categories);
    const shortcuts = useCategoryShortcuts(data);
    shortcuts.restore();
    data.value = [makeCategory(2, '校园'), makeCategory(3)];
    expect(shortcuts.shortcuts.value.map((category) => category.name)).toEqual(['校园', '分类 3']);
    data.value = [makeCategory(3)];
    expect(shortcuts.visibleIds.value).toEqual([3]);
  });

  it('兼容上一版保存的快捷分类，选择项由当前路由管理', () => {
    localStorage.setItem(
      'moelian-category-shortcuts',
      JSON.stringify({ ids: [3, 1], activeId: 3 }),
    );
    const shortcuts = useCategoryShortcuts(ref(categories));
    shortcuts.restore();
    shortcuts.toggle(5);
    expect(JSON.parse(localStorage.getItem('moelian-category-shortcuts') ?? '{}')).toEqual({
      ids: [5, 3, 1],
    });
  });

  it('漫画与小说书架 KeepAlive 并存时共享快捷分类状态，互不覆盖 localStorage', () => {
    const mangaShortcuts = useCategoryShortcuts(ref(categories));
    const novelShortcuts = useCategoryShortcuts(ref(categories));

    mangaShortcuts.restore();
    novelShortcuts.restore();

    mangaShortcuts.toggle(6);
    expect(mangaShortcuts.visibleIds.value).toEqual([6, 1, 2, 3, 4, 5]);
    expect(novelShortcuts.visibleIds.value).toEqual([6, 1, 2, 3, 4, 5]);

    novelShortcuts.toggle(2);
    expect(mangaShortcuts.visibleIds.value).toEqual([6, 1, 3, 4, 5]);
    expect(novelShortcuts.visibleIds.value).toEqual([6, 1, 3, 4, 5]);
    expect(JSON.parse(localStorage.getItem('moelian-category-shortcuts') ?? '{}')).toEqual({
      ids: [6, 1, 3, 4, 5],
    });
  });
});
