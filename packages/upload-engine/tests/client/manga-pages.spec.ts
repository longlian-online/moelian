import { describe, expect, it, vi } from 'vitest';

import { createUploadEngine } from '../../src/client/engine.ts';
import type { PutObjectInput } from '../../src/client/transport.ts';
import type { ProcessorWorkerApi } from '../../src/client/worker-types.ts';
import { createFileFromBytes, createSyntheticPng } from '../fixtures/synthetic-builders.ts';
import { createInMemoryTransport } from './in-memory-transport.ts';

const createStubProcessor = (
  sliceCountForName?: (fileName: string) => number,
): ProcessorWorkerApi => ({
  processImage: vi.fn<ProcessorWorkerApi['processImage']>(async (request) => {
    const count = sliceCountForName?.(request.fileName) ?? 1;
    const slices = Array.from({ length: count }, (_, idx) => ({
      bytes: new Uint8Array(64 + idx * 16).fill(idx + 1),
      ext: 'webp' as const,
      mimeType: 'image/webp',
      width: 800,
      height: count > 1 ? 4000 : 1200,
      usedOriginal: false,
    }));
    return {
      slices,
      originalWidth: 800,
      originalHeight: count > 1 ? 4000 * count : 1200,
    };
  }),
  processNovelDocument: vi.fn<ProcessorWorkerApi['processNovelDocument']>(async () => ({
    blocks: [],
    indexJsonBytes: new Uint8Array(2),
    wordCount: 0,
    images: [],
  })),
});

describe('UploadEngine 漫画单话补图与预签名批量直传辅助能力', () => {
  it('processMangaImages 按自然序处理多图、展开长条切片命名并校验魔数与空文件', async () => {
    const pngBytes = createSyntheticPng(16, 16);
    const file10 = createFileFromBytes(pngBytes, '10.png', { type: 'image/png' });
    const file2 = createFileFromBytes(pngBytes, '2.png', { type: 'image/png' });
    const fileLong = createFileFromBytes(pngBytes, '3_long.png', { type: 'image/png' });

    const transport = createInMemoryTransport();
    const stubProcessor = createStubProcessor((name) => (name === '3_long.png' ? 2 : 1));
    const engine = createUploadEngine({
      transport,
      processorOverride: stubProcessor,
      retryMinTimeoutMs: 1,
    });

    try {
      const progressEvents: Array<{ completedFiles: number; totalFiles: number }> = [];
      const results = await engine.processMangaImages([file10, fileLong, file2], {
        onProgress: (progress) => progressEvents.push(progress),
      });

      expect(stubProcessor.processImage).toHaveBeenCalledWith(
        expect.objectContaining({
          scope: 'manga',
          profile: 'mangaPage',
          encodeWebp: true,
          allowSlicing: true,
        }),
      );

      expect(results.map((item) => item.originalName)).toEqual([
        '2.png',
        '3_long.png (1/2)',
        '3_long.png (2/2)',
        '10.png',
      ]);
      expect(results.every((item) => item.ext === 'webp' && item.mimeType === 'image/webp')).toBe(
        true,
      );
      expect(results[1]).toMatchObject({ width: 800, height: 4000, size: 64 });
      expect(results[2]).toMatchObject({ width: 800, height: 4000, size: 80 });
      expect(progressEvents.at(-1)).toEqual({ completedFiles: 3, totalFiles: 3 });

      const fakeImage = createFileFromBytes(new TextEncoder().encode('not-an-image'), 'bad.png', {
        type: 'image/png',
      });
      await expect(engine.processMangaImages([fakeImage])).rejects.toThrow('格式不受支持');

      const emptyFile = createFileFromBytes(new Uint8Array(0), 'empty.png', {
        type: 'image/png',
      });
      await expect(engine.processMangaImages([emptyFile])).rejects.toThrow('内容不能为空');
    } finally {
      await engine.dispose();
    }
  });

  it('uploadPresignedObjects 并发直传、聚合进度并在传输期间维护 hasActiveUploads 护栏', async () => {
    const uploadedUrls: Array<string> = [];
    const activeSnapshots: Array<boolean> = [];
    let engineRef: ReturnType<typeof createUploadEngine> | null = null;

    const baseTransport = createInMemoryTransport();
    const engine = createUploadEngine({
      transport: {
        ...baseTransport,
        putObject: async (input: PutObjectInput) => {
          activeSnapshots.push(engineRef?.getSnapshot().hasActiveUploads ?? false);
          input.onProgress?.({ loaded: Math.floor(input.blob.size / 2), total: input.blob.size });
          uploadedUrls.push(input.url);
          input.onProgress?.({ loaded: input.blob.size, total: input.blob.size });
        },
      },
      processorOverride: createStubProcessor(),
      retryMinTimeoutMs: 1,
    });
    engineRef = engine;

    try {
      const percents: Array<number> = [];
      await engine.uploadPresignedObjects(
        [
          {
            url: 'https://cos.example/000002.webp',
            blob: new Blob([new Uint8Array(100)], { type: 'image/webp' }),
            contentType: 'image/webp',
          },
          {
            url: 'https://cos.example/000004.webp',
            blob: new Blob([new Uint8Array(200)], { type: 'image/webp' }),
            contentType: 'image/webp',
          },
        ],
        {
          onProgress: (percent) => percents.push(percent),
        },
      );

      expect(uploadedUrls).toHaveLength(2);
      expect(activeSnapshots.every(Boolean)).toBe(true);
      expect(engine.getSnapshot().hasActiveUploads).toBe(false);
      expect(percents.at(-1)).toBe(100);
    } finally {
      await engine.dispose();
    }
  });
});
