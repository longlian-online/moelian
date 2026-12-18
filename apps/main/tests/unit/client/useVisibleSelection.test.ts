import { describe, expect, it } from 'vitest';
import { ref } from 'vue';

import { useVisibleSelection } from '~/composables/useVisibleSelection';

describe('useVisibleSelection', () => {
  it('切换可见项与全选状态，并忽略不可见 ID', () => {
    const visibleIds = ref([1, 2, 3]);
    const { selectedIds, allSelected, toggle, toggleAll, clear } = useVisibleSelection(visibleIds);

    expect([...selectedIds.value]).toEqual([]);
    expect(allSelected.value).toBe(false);

    toggle(999);
    expect([...selectedIds.value]).toEqual([]);

    toggle(1);
    toggle(3);
    expect([...selectedIds.value]).toEqual([1, 3]);
    expect(allSelected.value).toBe(false);

    toggle(2);
    expect(allSelected.value).toBe(true);

    toggleAll();
    expect([...selectedIds.value]).toEqual([]);
    expect(allSelected.value).toBe(false);

    toggleAll();
    expect([...selectedIds.value]).toEqual([1, 2, 3]);
    expect(allSelected.value).toBe(true);

    clear();
    expect([...selectedIds.value]).toEqual([]);
  });

  it('可见列表变化时派生结果自动按交集裁切，并同步更新全选态', () => {
    const visibleIds = ref([1, 2, 3]);
    const { selectedIds, allSelected, toggle } = useVisibleSelection(visibleIds);

    toggle(1);
    toggle(2);
    expect(allSelected.value).toBe(false);

    // 列表缩减为 [2] 时，离开的 1 不再暴露且当前页自然满足全选。
    visibleIds.value = [2];
    expect([...selectedIds.value]).toEqual([2]);
    expect(allSelected.value).toBe(true);

    // 列表为空时全选态应为 false。
    visibleIds.value = [];
    expect([...selectedIds.value]).toEqual([]);
    expect(allSelected.value).toBe(false);
  });

  it('禁用态屏蔽读写并返回空选择集合', () => {
    const visibleIds = ref([1, 2]);
    const disabled = ref(false);
    const { selectedIds, allSelected, toggle, toggleAll } = useVisibleSelection(
      visibleIds,
      disabled,
    );

    toggle(1);
    expect([...selectedIds.value]).toEqual([1]);

    disabled.value = true;
    expect([...selectedIds.value]).toEqual([]);
    expect(allSelected.value).toBe(false);

    toggle(2);
    toggleAll();
    expect([...selectedIds.value]).toEqual([]);

    disabled.value = false;
    expect([...selectedIds.value]).toEqual([1]);
  });
});
