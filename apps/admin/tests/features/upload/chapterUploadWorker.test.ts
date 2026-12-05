import mammoth from 'mammoth';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { WorkerRequest, WorkerResponse } from '@/features/upload/types';

type MammothImageConverter = Parameters<typeof mammoth.images.imgElement>[0];

const { imageConverters } = vi.hoisted(
  (): { readonly imageConverters: Array<MammothImageConverter> } => ({
    imageConverters: [],
  }),
);

vi.mock('mammoth', () => ({
  default: {
    convertToHtml: vi.fn<typeof mammoth.convertToHtml>(),
    images: {
      imgElement: vi.fn<typeof mammoth.images.imgElement>((handler) => {
        imageConverters.push(handler);
        return { __mammothBrand: 'ImageConverter' };
      }),
    },
  },
}));

afterEach(() => {
  imageConverters.length = 0;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

interface WorkerHarnessOptions {
  readonly webpBlob?: Blob;
  readonly bitmapWidth?: number;
  readonly bitmapHeight?: number;
}

const loadWorker = async (options: WorkerHarnessOptions = {}) => {
  const webpBlob = options.webpBlob ?? new Blob([new Uint8Array(6)], { type: 'image/webp' });
  const bitmapWidth = options.bitmapWidth ?? 1;
  const bitmapHeight = options.bitmapHeight ?? 1;
  const postMessage = vi.fn<(message: WorkerResponse) => void>();
  const closeBitmap = vi.fn<() => void>();

  class MockOffscreenCanvas {
    getContext() {
      return { drawImage: vi.fn<() => void>() };
    }
    async convertToBlob() {
      return webpBlob;
    }
  }

  let messageListener: ((event: Event) => void) | undefined;
  const workerGlobal = {
    postMessage,
    OffscreenCanvas: MockOffscreenCanvas,
    createImageBitmap: async () => ({
      width: bitmapWidth,
      height: bitmapHeight,
      close: closeBitmap,
    }),
    addEventListener: (type: string, listener: (event: Event) => void) => {
      if (type === 'message') {
        messageListener = listener;
      }
    },
  };

  vi.stubGlobal('self', workerGlobal);
  vi.stubGlobal('OffscreenCanvas', MockOffscreenCanvas);
  vi.stubGlobal('createImageBitmap', workerGlobal.createImageBitmap);
  vi.resetModules();
  await import('@/workers/chapter-upload.worker');

  if (messageListener === undefined) {
    throw new Error('expected worker message listener');
  }

  const dispatch = (data: WorkerRequest) => {
    messageListener?.(new MessageEvent('message', { data }));
  };

  return { postMessage, dispatch, closeBitmap };
};

describe('chapter-upload.worker', () => {
  it.each([8, 10, 12])('WebP 体积为 %i 字节时自动择优选择更小产物', async (size) => {
    const source = new File([new Uint8Array(10)], 'page.jpg', { type: 'image/jpeg' });
    const webp = new Blob([new Uint8Array(size)], { type: 'image/webp' });
    const { postMessage, dispatch, closeBitmap } = await loadWorker({ webpBlob: webp });

    dispatch({ type: 'manga', sources: [{ name: source.name, file: source }] });

    await vi.waitFor(() => {
      expect(postMessage).toHaveBeenCalledWith({ type: 'done' });
    });

    const result = postMessage.mock.calls
      .map(([message]) => message)
      .find((message) => message.type === 'manga-item');
    const expectedOutput = size < source.size ? webp : source;
    expect(result?.file.blob).toBe(expectedOutput);
    expect(result?.file.size).toBe(expectedOutput.size);
    expect(result?.file.originalSize).toBe(source.size);
    expect(Boolean(result?.file.original)).toBe(size >= source.size);
    expect(closeBitmap).toHaveBeenCalledTimes(1);
  });

  it('原图透传模式直接保留原文件并跳过画布重编码', async () => {
    const source = new File([new Uint8Array(16)], 'long.png', { type: 'image/png' });
    const { postMessage, dispatch, closeBitmap } = await loadWorker();

    dispatch({
      type: 'manga',
      sources: [{ name: source.name, file: source }],
      originalSources: [source.name],
    });

    await vi.waitFor(() => {
      expect(postMessage).toHaveBeenCalledWith({ type: 'done' });
    });

    const result = postMessage.mock.calls
      .map(([message]) => message)
      .find((message) => message.type === 'manga-item');
    expect(result?.file.blob).toBe(source);
    expect(result?.file.size).toBe(source.size);
    expect(result?.file.original).toBe(true);
    expect(closeBitmap).not.toHaveBeenCalled();
  });

  it('图片尺寸超限时为单图回传错误并正常收尾', async () => {
    const source = new File([new Uint8Array(12)], 'huge.png', { type: 'image/png' });
    const { postMessage, dispatch, closeBitmap } = await loadWorker({
      bitmapWidth: 20_000,
      bitmapHeight: 100,
    });

    dispatch({ type: 'manga', sources: [{ name: source.name, file: source }] });

    await vi.waitFor(() => {
      expect(postMessage).toHaveBeenCalledWith({ type: 'done' });
    });

    const result = postMessage.mock.calls
      .map(([message]) => message)
      .find((message) => message.type === 'manga-item');
    expect(result?.file.error).toContain('图片尺寸过大');
    expect(result?.file.size).toBe(source.size);
    expect(closeBitmap).toHaveBeenCalledTimes(1);
  });

  it('漫画收到不支持的压缩包格式时直接返回错误事件', async () => {
    const archive = new File([new Uint8Array(8)], 'chapter.zip', { type: 'application/zip' });
    const { postMessage, dispatch } = await loadWorker();

    dispatch({ type: 'manga', sources: [{ name: archive.name, file: archive }] });

    await vi.waitFor(() => {
      const errorMsg = postMessage.mock.calls
        .map(([message]) => message)
        .find((message) => message.type === 'error');
      expect(errorMsg?.message).toContain('chapter.zip');
    });
  });

  it('小说解析 DOCX 时按序提取内嵌插图并拒绝非 DOCX 文件', async () => {
    vi.mocked(mammoth.convertToHtml).mockImplementation(async () => {
      const convertImage = imageConverters.at(-1);
      const readImage = (async () =>
        btoa('png-bytes')) as Parameters<MammothImageConverter>[0]['read'];
      const rendered = await convertImage?.({
        contentType: 'image/png',
        readAsArrayBuffer: async () => new ArrayBuffer(0),
        readAsBase64String: async () => btoa('png-bytes'),
        readAsBuffer: async () => Promise.reject(new Error('unused in browser worker')),
        read: readImage,
      });
      return {
        value: `<p>正文</p><img src="${rendered?.src ?? ''}" />`,
        messages: [],
      };
    });

    const docxFile = new File([new Uint8Array(10)], '第一话.docx');
    const badFile = new File([new Uint8Array(4)], 'notes.txt');
    const { postMessage, dispatch } = await loadWorker();

    dispatch({
      type: 'novel',
      sources: [
        { name: docxFile.name, file: docxFile },
        { name: badFile.name, file: badFile },
      ],
    });

    await vi.waitFor(() => {
      expect(postMessage).toHaveBeenCalledWith({ type: 'done' });
    });

    const novelItems = postMessage.mock.calls
      .map(([message]) => message)
      .filter((message) => message.type === 'novel-item');
    expect(novelItems).toHaveLength(2);
    expect(novelItems[0]?.html).toContain('placeholder_1');
    expect(novelItems[0]?.images).toHaveLength(1);
    expect(novelItems[0]?.images[0]?.name).toBe('placeholder_1.png');
    expect(novelItems[1]?.error).toContain('DOCX');
  });
});
