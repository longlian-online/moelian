import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  cropImageToWebpFile,
  croppedCoverFile,
  renderCroppedImageToCanvas,
} from '@/features/media/cover-encode';
import type { PixelCropArea } from '@/features/media/cover-encode';

const ORIGINAL_GET_CONTEXT_DESCRIPTOR = Object.getOwnPropertyDescriptor(
  HTMLCanvasElement.prototype,
  'getContext',
);

afterEach(() => {
  if (ORIGINAL_GET_CONTEXT_DESCRIPTOR !== undefined) {
    Object.defineProperty(
      HTMLCanvasElement.prototype,
      'getContext',
      ORIGINAL_GET_CONTEXT_DESCRIPTOR,
    );
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('cover-encode', () => {
  it('裁剪结果以质量 90 输出 WebP 并使用匹配的扩展名', async () => {
    const toBlob = vi.fn<HTMLCanvasElement['toBlob']>((callback) =>
      callback(new Blob(['webp'], { type: 'image/webp' })),
    );
    const file = await croppedCoverFile({ toBlob }, '封面.png');
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/webp', 0.9);
    expect(file.name).toBe('封面-cropped.webp');
    expect(file.type).toBe('image/webp');
  });

  it('编码失败或浏览器回退到 PNG 时拒绝上传伪 WebP', async () => {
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

  it('90 度旋转裁切按旋转包围盒计算中间画布并准确导出 WebP', async () => {
    class MockImage {
      naturalWidth = 200;
      naturalHeight = 100;
      width = 200;
      height = 100;
      crossOrigin = '';
      private loadListeners: Array<() => void> = [];

      addEventListener(type: string, listener: () => void) {
        if (type === 'load') {
          this.loadListeners.push(listener);
        }
      }

      set src(_value: string) {
        queueMicrotask(() => {
          this.loadListeners.forEach((listener) => listener());
        });
      }
    }

    interface RecordedCanvas {
      width: number;
      height: number;
      translate: ReturnType<typeof vi.fn>;
      rotate: ReturnType<typeof vi.fn>;
      drawImage: ReturnType<typeof vi.fn>;
    }

    const createdCanvases: Array<RecordedCanvas> = [];
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      configurable: true,
      writable: true,
      value(this: HTMLCanvasElement) {
        const translate = vi.fn<(...args: Array<unknown>) => void>();
        const rotate = vi.fn<(...args: Array<unknown>) => void>();
        const drawImage = vi.fn<(...args: Array<unknown>) => void>();
        const record: RecordedCanvas = {
          width: this.width,
          height: this.height,
          translate,
          rotate,
          drawImage,
        };
        createdCanvases.push(record);
        return {
          translate,
          rotate,
          drawImage,
        };
      },
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((cb) => {
      cb(new Blob(['rotated-webp'], { type: 'image/webp' }));
    });
    vi.stubGlobal('Image', MockImage);

    const cropArea: PixelCropArea = { x: 10, y: 20, width: 80, height: 120 };
    const canvas = await renderCroppedImageToCanvas('blob:source', cropArea, 90);
    expect(canvas.width).toBe(80);
    expect(canvas.height).toBe(120);

    // 200x100 原图顺时针旋转 90° 后中间包围盒画布尺寸应为 100x200。
    const rotatedRecord = createdCanvases[1];
    expect(rotatedRecord?.width).toBe(100);
    expect(rotatedRecord?.height).toBe(200);
    expect(rotatedRecord?.rotate).toHaveBeenCalledWith(Math.PI / 2);

    const outputFile = await cropImageToWebpFile('blob:source', cropArea, 'avatar.png', 90);
    expect(outputFile.name).toBe('avatar-cropped.webp');
    expect(outputFile.type).toBe('image/webp');
  });
});
