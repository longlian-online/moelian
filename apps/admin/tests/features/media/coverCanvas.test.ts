import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_COVER_BACKGROUND_URL,
  DEFAULT_COVER_HEIGHT,
  DEFAULT_COVER_WIDTH,
  generateDefaultCoverFile,
} from '@/features/media/cover-canvas';
import type { GenerateDefaultCoverOptions } from '@/features/media/cover-canvas';

interface MockCanvasEnv {
  readonly loadedSources: Array<string>;
  readonly drawImage: ReturnType<typeof vi.fn>;
  readonly fillRect: ReturnType<typeof vi.fn>;
  readonly strokeText: ReturnType<typeof vi.fn>;
  readonly fillText: ReturnType<typeof vi.fn>;
  readonly toBlob: ReturnType<typeof vi.fn>;
  readonly canvasSizes: Array<{ width: number; height: number }>;
  fillStyles: Array<string>;
}

const ORIGINAL_GET_CONTEXT_DESCRIPTOR = Object.getOwnPropertyDescriptor(
  HTMLCanvasElement.prototype,
  'getContext',
);

const setupMockCanvasEnv = (options: {
  readonly imageOutcome: 'load' | 'error';
  readonly blobResult: Blob | null;
}): MockCanvasEnv => {
  const loadedSources: Array<string> = [];
  const drawImage = vi.fn<(...args: Array<unknown>) => void>();
  const fillRect = vi.fn<(...args: Array<unknown>) => void>();
  const strokeText = vi.fn<(...args: Array<unknown>) => void>();
  const fillText = vi.fn<(...args: Array<unknown>) => void>();
  const fillStyles: Array<string> = [];
  const canvasSizes: Array<{ width: number; height: number }> = [];
  const toBlob = vi.fn<HTMLCanvasElement['toBlob']>((callback) => callback(options.blobResult));

  class MockImage {
    crossOrigin = '';
    private listeners: Record<string, Array<() => void>> = {};

    addEventListener(type: string, listener: () => void) {
      this.listeners[type] ??= [];
      this.listeners[type].push(listener);
    }

    set src(value: string) {
      loadedSources.push(value);
      queueMicrotask(() => {
        this.listeners[options.imageOutcome]?.forEach((listener) => listener());
      });
    }
  }

  let currentFillStyle = '';
  const mockCtx = {
    get fillStyle() {
      return currentFillStyle;
    },
    set fillStyle(value: string) {
      currentFillStyle = value;
      fillStyles.push(value);
    },
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    drawImage,
    fillRect,
    strokeText,
    fillText,
    beginPath: vi.fn<() => void>(),
    moveTo: vi.fn<() => void>(),
    lineTo: vi.fn<() => void>(),
    arcTo: vi.fn<() => void>(),
    closePath: vi.fn<() => void>(),
    fill: vi.fn<() => void>(),
    measureText: (text: string) => ({
      width:
        [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].length * 24,
    }),
  };

  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    writable: true,
    value(this: HTMLCanvasElement) {
      canvasSizes.push({ width: this.width, height: this.height });
      return mockCtx;
    },
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(toBlob);

  vi.stubGlobal('Image', MockImage);

  return {
    loadedSources,
    drawImage,
    fillRect,
    strokeText,
    fillText,
    toBlob,
    canvasSizes,
    fillStyles,
  };
};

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

describe('generateDefaultCoverFile', () => {
  it('默认加载 /default-cover.webp 并以 278x400 尺寸与 90% 质量输出 .webp 封面', async () => {
    const env = setupMockCanvasEnv({
      imageOutcome: 'load',
      blobResult: new Blob(['webp-bytes'], { type: 'image/webp' }),
    });

    const input: GenerateDefaultCoverOptions = {
      author: '星野',
      title: '白夜回声',
    };
    const file = await generateDefaultCoverFile(input);

    expect(DEFAULT_COVER_WIDTH).toBe(278);
    expect(DEFAULT_COVER_HEIGHT).toBe(400);
    expect(DEFAULT_COVER_BACKGROUND_URL).toBe('/default-cover.webp');
    expect(env.loadedSources).toEqual(['/default-cover.webp']);
    expect(env.canvasSizes[0]).toEqual({ width: 278, height: 400 });
    expect(env.drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 278, 400);
    expect(env.toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/webp', 0.9);
    expect(file.name).toBe('白夜回声.webp');
    expect(file.type).toBe('image/webp');
  });

  it('底图加载失败时回退 #fef08a 暖色底布并仍输出合法 WebP，且截断超长代理对标题不拆裂字符', async () => {
    const env = setupMockCanvasEnv({
      imageOutcome: 'error',
      blobResult: new Blob(['fallback-webp'], { type: 'image/webp' }),
    });

    const file = await generateDefaultCoverFile({
      author: '作者名',
      title: '🌸🌺🌼🌻🌷🌹💐🪷🌸🌺🌼🌻🌷🌹💐🪷🌸🌺',
    });

    expect(env.drawImage).not.toHaveBeenCalled();
    expect(env.fillStyles).toContain('#fef08a');
    expect(env.fillRect).toHaveBeenCalledWith(0, 0, 278, 400);
    expect(file.type).toBe('image/webp');
    // 截断时每个绘制字符都不应包含孤立 UTF-16 代理码元。
    for (const call of env.fillText.mock.calls) {
      const drawn = String(call[0]);
      expect(drawn.includes('\uFFFD')).toBe(false);
    }
  });

  it('浏览器不支持 WebP 编码或导出为空时明确拒绝', async () => {
    setupMockCanvasEnv({
      imageOutcome: 'load',
      blobResult: new Blob(['png-fallback'], { type: 'image/png' }),
    });
    await expect(generateDefaultCoverFile({ author: '星野', title: '测试' })).rejects.toThrow(
      '当前浏览器不支持 WebP 编码',
    );

    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setupMockCanvasEnv({
      imageOutcome: 'load',
      blobResult: null,
    });
    await expect(generateDefaultCoverFile({ author: '星野', title: '测试' })).rejects.toThrow(
      '无法生成默认封面',
    );
  });
});
