import { describe, expect, it } from 'vitest';

import {
  buildSortableOrderKey,
  moveArrayItem,
  moveSortableItemById,
  resolveCommittedSortableMove,
} from '@/lib/dnd';

interface SampleItem {
  readonly id: string;
}

const getId = (item: SampleItem): string => item.id;

describe('dnd pure helpers', () => {
  it('moveArrayItem 按起止下标移动条目并在越界或同位时原样返回引用', () => {
    const items = ['a', 'b', 'c', 'd'];

    expect(moveArrayItem(items, 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveArrayItem(items, 3, 1)).toEqual(['a', 'd', 'b', 'c']);
    expect(moveArrayItem(items, 1, 1)).toBe(items);
    expect(moveArrayItem(items, -1, 2)).toBe(items);
    expect(moveArrayItem(items, 0, 9)).toBe(items);
    expect(moveArrayItem(items, 0.5, 2)).toBe(items);
  });

  it('moveSortableItemById 基于唯一标识重排并忽略同位或不存在标识', () => {
    const items: ReadonlyArray<SampleItem> = [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }];

    const moved = moveSortableItemById(items, getId, 'p3', 'p1');
    expect(moved.move).toEqual({ from: 2, to: 0 });
    expect(moved.items.map(getId)).toEqual(['p3', 'p1', 'p2']);

    const same = moveSortableItemById(items, getId, 'p2', 'p2');
    expect(same.move).toBeNull();
    expect(same.items).toBe(items);

    const missing = moveSortableItemById(items, getId, 'p9', 'p1');
    expect(missing.move).toBeNull();
    expect(missing.items).toBe(items);
  });

  it('resolveCommittedSortableMove 对比拖拽前后基线与预览态并返回最终位移', () => {
    const base: ReadonlyArray<SampleItem> = [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }];
    const preview: ReadonlyArray<SampleItem> = [{ id: 'p2' }, { id: 'p3' }, { id: 'p1' }];

    expect(resolveCommittedSortableMove(base, preview, getId, 'p1')).toEqual({ from: 0, to: 2 });
    expect(resolveCommittedSortableMove(base, base, getId, 'p1')).toBeNull();
    expect(resolveCommittedSortableMove(base, preview, getId, 'missing')).toBeNull();
  });

  it('buildSortableOrderKey 对顺序变化敏感且对相同序列输出一致键', () => {
    const a: ReadonlyArray<SampleItem> = [{ id: 'p1' }, { id: 'p2' }];
    const b: ReadonlyArray<SampleItem> = [{ id: 'p1' }, { id: 'p2' }];
    const c: ReadonlyArray<SampleItem> = [{ id: 'p2' }, { id: 'p1' }];

    expect(buildSortableOrderKey(a, getId)).toBe(buildSortableOrderKey(b, getId));
    expect(buildSortableOrderKey(a, getId)).not.toBe(buildSortableOrderKey(c, getId));
  });
});
