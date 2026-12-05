import { expect, it } from 'vitest';

import { fitPreviewImage } from '@/features/upload/kernel/preview';

it('竖页完整适应预览高度并保持原比例', () => {
  expect(fitPreviewImage(1000, 2000, 1000, 600, 0)).toEqual({
    width: 300,
    height: 600,
  });
  expect(fitPreviewImage(1000, 2000, 1000, 600, 90)).toEqual({
    width: 500,
    height: 1000,
  });
});
