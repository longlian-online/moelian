import { describe, expect, it } from 'vitest';

import { moveUploadItem } from '@/features/upload/kernel/order';

describe('上传队列拖拽排序', () => {
  it('返回新数组插入目标位置并保留中间文件相对顺序，且不修改原数组', () => {
    const original = ['1', '2', '3', '4'];
    const movedForward = moveUploadItem(original, 0, 3);
    expect(movedForward).toEqual(['2', '3', '4', '1']);
    expect(original).toEqual(['1', '2', '3', '4']);
    expect(movedForward).not.toBe(original);

    const movedBackward = moveUploadItem(movedForward, 3, 1);
    expect(movedBackward).toEqual(['2', '1', '3', '4']);
    expect(movedForward).toEqual(['2', '3', '4', '1']);
  });

  it('忽略越界、同位或无效位置并返回原数组引用', () => {
    const items = ['1', '2'];
    for (const target of [-1, 0, 2, Number.NaN, 0.5]) {
      const result = moveUploadItem(items, 0, target);
      expect(result).toBe(items);
    }
    expect(items).toEqual(['1', '2']);
  });
});
