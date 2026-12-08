import { describe, expect, it } from 'vitest';

import { fitPreviewImage } from '@/lib/image-preview';

describe('fitPreviewImage', () => {
  it('竖页在 0° 与 180° 下完整适应预览高度并保持原比例', () => {
    expect(fitPreviewImage(1000, 2000, 1000, 600, 0)).toEqual({
      width: 300,
      height: 600,
    });
    expect(fitPreviewImage(1000, 2000, 1000, 600, 180)).toEqual({
      width: 300,
      height: 600,
    });
  });

  it('竖页在 90° 与 270°（含负角）下按旋转后外接框等比缩放', () => {
    expect(fitPreviewImage(1000, 2000, 1000, 600, 90)).toEqual({
      width: 500,
      height: 1000,
    });
    expect(fitPreviewImage(1000, 2000, 1000, 600, 270)).toEqual({
      width: 500,
      height: 1000,
    });
    expect(fitPreviewImage(1000, 2000, 1000, 600, -90)).toEqual({
      width: 500,
      height: 1000,
    });
  });

  it('横页优先贴合较窄的可用边界并保持原比例', () => {
    expect(fitPreviewImage(2000, 1000, 800, 600, 0)).toEqual({
      width: 800,
      height: 400,
    });
    expect(fitPreviewImage(2000, 1000, 800, 600, 90)).toEqual({
      width: 600,
      height: 300,
    });
  });
});
