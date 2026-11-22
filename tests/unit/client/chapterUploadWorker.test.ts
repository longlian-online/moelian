import { afterEach, expect, it, vi } from 'vitest';

import type { WorkerRequest, WorkerResponse } from '~/shared/types/upload-worker';

vi.mock('mammoth', () => ({ default: {} }));

afterEach(() => vi.unstubAllGlobals());

it.each([8, 10, 12])('selects the smaller upload when WebP has %i bytes', async (size) => {
  const source = new File([new Uint8Array(10)], 'page.jpg', {
    type: 'image/jpeg',
  });
  const webp = new Blob([new Uint8Array(size)], { type: 'image/webp' });
  const postMessage = vi.fn<(message: WorkerResponse) => void>();
  class Canvas {
    getContext() {
      return { drawImage: vi.fn<() => void>() };
    }
    async convertToBlob() {
      return webp;
    }
  }
  let messageListener: ((event: { data: WorkerRequest }) => void) | undefined;
  const worker = {
    postMessage,
    OffscreenCanvas: Canvas,
    createImageBitmap: async () => ({ width: 1, height: 1, close: vi.fn<() => void>() }),
    addEventListener: (type: string, listener: (event: { data: WorkerRequest }) => void) => {
      if (type === 'message') messageListener = listener;
    },
  };
  vi.stubGlobal('self', worker);
  vi.stubGlobal('OffscreenCanvas', Canvas);
  vi.stubGlobal('createImageBitmap', worker.createImageBitmap);
  vi.resetModules();
  await import('~/workers/chapter-upload.worker');
  if (!messageListener) throw new Error('expected worker message listener');
  messageListener({
    data: { type: 'manga', sources: [{ name: source.name, file: source }] },
  });
  await vi.waitFor(() => {
    expect(postMessage).toHaveBeenCalledWith({ type: 'done' });
  });

  const result = postMessage.mock.calls
    .map(([message]) => message)
    .find((message) => message.type === 'manga-item');
  expect(result?.file.blob).toBe(size < source.size ? webp : source);
  expect(result?.file.originalSize).toBe(source.size);
  expect(Boolean(result?.file.original)).toBe(size >= source.size);
});
