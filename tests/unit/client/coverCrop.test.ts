// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest';
import { createApp, h, nextTick } from 'vue';

import { useCoverCrop } from '~/composables/useCoverCrop';
import { croppedCoverFile } from '~/utils/upload/cover';

it('裁剪结果以质量90输出WebP并使用匹配的扩展名', async () => {
  const toBlob = vi.fn<HTMLCanvasElement['toBlob']>((callback) =>
    callback(new Blob(['webp'], { type: 'image/webp' })),
  );
  const file = await croppedCoverFile({ toBlob }, '封面.png');
  expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/webp', 0.9);
  expect(file.name).toBe('封面-cropped.webp');
  expect(file.type).toBe('image/webp');
});
it('编码失败或浏览器回退到PNG时拒绝上传伪WebP', async () => {
  await expect(
    croppedCoverFile({ toBlob: (callback) => callback(null) }, 'cover.jpg'),
  ).rejects.toThrow('无法生成裁剪图片');
  await expect(
    croppedCoverFile(
      {
        toBlob: (callback) => callback(new Blob(['x'], { type: 'image/png' })),
      },
      'cover.jpg',
    ),
  ).rejects.toThrow('当前浏览器不支持 WebP 编码');
});

it('选择后等待确认才产生可上传封面，取消会清理资源', async () => {
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:cover');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  let crop!: ReturnType<typeof useCoverCrop>;
  const app = createApp({
    setup() {
      crop = useCoverCrop();
      return () => h('div');
    },
  });
  app.mount(document.createElement('div'));
  try {
    crop.selectedCoverFile.value = new File(['original'], 'cover.png');
    await nextTick();
    expect(crop.cropDialogOpen.value).toBe(true);
    expect(crop.coverFile.value).toBeNull();
    const result = new File(['converted'], 'cover.webp', {
      type: 'image/webp',
    });
    crop.confirmCrop(result);
    await nextTick();
    expect(crop.coverFile.value).toBe(result);
    expect(crop.selectedCoverFile.value).toBe(result);
    expect(crop.cropDialogOpen.value).toBe(false);
    expect(revoke).toHaveBeenCalledWith('blob:cover');
    crop.cancelCrop();
    expect(crop.coverFile.value).toBeNull();
  } finally {
    app.unmount();
    create.mockRestore();
    revoke.mockRestore();
  }
});
