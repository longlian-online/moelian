import { describe, expect, it } from 'vitest';

import { moveArrayItem } from '@/lib/array';

describe('moveArrayItem', () => {
  it('按起止下标移动条目且不原地修改原数组', () => {
    const items = ['a', 'b', 'c', 'd'];

    const movedForward = moveArrayItem(items, 0, 2);
    expect(movedForward).toEqual(['b', 'c', 'a', 'd']);
    expect(items).toEqual(['a', 'b', 'c', 'd']);

    expect(moveArrayItem(items, 3, 1)).toEqual(['a', 'd', 'b', 'c']);
  });

  it('在同位、越界或非整数下标时原样返回原引用', () => {
    const items = ['a', 'b', 'c', 'd'];

    expect(moveArrayItem(items, 1, 1)).toBe(items);
    expect(moveArrayItem(items, -1, 2)).toBe(items);
    expect(moveArrayItem(items, 0, 9)).toBe(items);
    expect(moveArrayItem(items, 0.5, 2)).toBe(items);
    expect(moveArrayItem(items, 1, Number.NaN)).toBe(items);
  });
});
