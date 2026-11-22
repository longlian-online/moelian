import { describe, expect, it } from 'vitest';

import { moveUploadItem } from '../../../utils/upload/order';

describe('上传队列拖拽排序', () => {
  it('插入目标位置并保留中间文件的相对顺序', () => {
    const items = ['1', '2', '3', '4'];
    moveUploadItem(items, 0, 3);
    expect(items).toEqual(['2', '3', '4', '1']);
    moveUploadItem(items, 3, 1);
    expect(items).toEqual(['2', '1', '3', '4']);
  });
  it('忽略越界或无效位置', () => {
    const items = ['1', '2'];
    for (const target of [-1, 2, NaN, 0.5]) moveUploadItem(items, 0, target);
    expect(items).toEqual(['1', '2']);
  });
});
