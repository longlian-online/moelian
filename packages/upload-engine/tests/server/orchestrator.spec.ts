import { describe, expect, it, vi } from 'vitest';

import {
  ContentType,
  NOVEL_INDEX_FILENAME,
  NOVEL_INDEX_MAX_BYTES,
} from '@moelian/contracts/common';

import {
  createUploadStorageOrchestrator,
  UPLOAD_ORCHESTRATOR_ERROR_CODES,
  UploadOrchestratorError,
} from '../../src/server/index.ts';
import type { PromoteFileMapping } from '../../src/server/index.ts';
import { InMemoryStoragePort } from './in-memory-storage-port.ts';

const createFastOrchestrator = (
  storage: InMemoryStoragePort,
  overrides?: Parameters<typeof createUploadStorageOrchestrator>[1],
) =>
  createUploadStorageOrchestrator(storage, {
    copyRetryMinTimeoutMs: 0,
    copyRetryMaxTimeoutMs: 0,
    ...overrides,
  });

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

describe('@moelian/upload-engine/server UploadStorageOrchestrator', () => {
  describe('verifyChapterObjects', () => {
    it('支持直接核验 ExtractManga/ 与 ExtractNovel/ 直传产物目录', async () => {
      const storage = new InMemoryStoragePort();
      const orchestrator = createFastOrchestrator(storage);

      const mangaPrefix = 'ExtractManga/work-7/token-1/';
      storage.seed(`${mangaPrefix}000001.webp`, new Uint8Array(64), 'image/webp');
      storage.seed(`${mangaPrefix}000002.webp`, new Uint8Array(96), 'image/webp');

      await expect(
        orchestrator.verifyChapterObjects({
          prefix: mangaPrefix,
          contentType: ContentType.Manga,
          files: [
            { name: '000001.webp', size: 64 },
            { name: '000002.webp', size: 96 },
          ],
        }),
      ).resolves.toEqual({
        ok: true,
        objects: [
          { key: `${mangaPrefix}000001.webp`, size: 64 },
          { key: `${mangaPrefix}000002.webp`, size: 96 },
        ],
        totalBytes: 160,
        pageCount: 2,
        wordCount: null,
      });

      const novelPrefix = 'ExtractNovel/work-8/token-1/';
      const indexJson = JSON.stringify([
        { type: 'text', content: '直传正文' },
        { type: 'img', url: 'placeholder_1' },
      ]);
      const indexBytes = Buffer.byteLength(indexJson, 'utf8');
      storage.seed(`${novelPrefix}${NOVEL_INDEX_FILENAME}`, indexJson, 'application/json');
      storage.seed(`${novelPrefix}placeholder_1.webp`, new Uint8Array(320), 'image/webp');

      await expect(
        orchestrator.verifyChapterObjects({
          prefix: novelPrefix,
          contentType: ContentType.Novel,
          files: [
            { name: NOVEL_INDEX_FILENAME, size: indexBytes },
            { name: 'placeholder_1.webp', size: 320 },
          ],
        }),
      ).resolves.toMatchObject({
        ok: true,
        totalBytes: indexBytes + 320,
        pageCount: null,
        wordCount: 4,
      });
    });

    it('校验漫画章节目录成功，并在缺失、大小不符、多余文件与空清单时返回结构化失败', async () => {
      const storage = new InMemoryStoragePort();
      const prefix = 'ExtractManga/work-1/chapter-manga-1/';
      storage.seed(`${prefix}000001.webp`, new Uint8Array(120), 'image/webp');
      storage.seed(`${prefix}000002.webp`, new Uint8Array(240), 'image/webp');

      const orchestrator = createFastOrchestrator(storage);

      const emptyResult = await orchestrator.verifyChapterObjects({
        prefix,
        contentType: ContentType.Manga,
        files: [],
      });
      expect(emptyResult).toMatchObject({ ok: false, reason: 'empty_manifest' });

      const okResult = await orchestrator.verifyChapterObjects({
        prefix,
        contentType: ContentType.Manga,
        files: [
          { name: '000001.webp', size: 120 },
          { name: '000002.webp', size: 240 },
        ],
      });
      expect(okResult).toEqual({
        ok: true,
        objects: [
          { key: `${prefix}000001.webp`, size: 120 },
          { key: `${prefix}000002.webp`, size: 240 },
        ],
        totalBytes: 360,
        pageCount: 2,
        wordCount: null,
      });

      const missingResult = await orchestrator.verifyChapterObjects({
        prefix,
        contentType: ContentType.Manga,
        files: [
          { name: '000001.webp', size: 120 },
          { name: '000003.webp', size: 99 },
        ],
      });
      expect(missingResult).toMatchObject({
        ok: false,
        reason: 'missing_object',
        missingNames: ['000003.webp'],
      });

      const mismatchResult = await orchestrator.verifyChapterObjects({
        prefix,
        contentType: ContentType.Manga,
        files: [
          { name: '000001.webp', size: 120 },
          { name: '000002.webp', size: 241 },
        ],
      });
      expect(mismatchResult).toMatchObject({
        ok: false,
        reason: 'size_mismatch',
        mismatchedNames: ['000002.webp'],
      });

      storage.seed(`${prefix}extra.webp`, new Uint8Array(10), 'image/webp');
      const countMismatchResult = await orchestrator.verifyChapterObjects({
        prefix,
        contentType: ContentType.Manga,
        files: [
          { name: '000001.webp', size: 120 },
          { name: '000002.webp', size: 240 },
        ],
      });
      expect(countMismatchResult).toMatchObject({
        ok: false,
        reason: 'object_count_mismatch',
      });
    });

    it('支持 prefetchedObjects 免重复列举，并拦截非法存储前缀', async () => {
      const storage = new InMemoryStoragePort();
      const prefix = 'ExtractManga/work-1/chapter-prefetch/';
      const orchestrator = createFastOrchestrator(storage);

      const prefetched = [{ key: `${prefix}000001.webp`, size: 64 }];
      const result = await orchestrator.verifyChapterObjects({
        prefix,
        contentType: ContentType.Manga,
        files: [{ name: '000001.webp', size: 64 }],
        prefetchedObjects: prefetched,
      });

      expect(result).toEqual({
        ok: true,
        objects: prefetched,
        totalBytes: 64,
        pageCount: 1,
        wordCount: null,
      });
      expect(storage.listCalls).toHaveLength(0);

      await expect(
        orchestrator.verifyChapterObjects({
          prefix: '../escape/',
          contentType: ContentType.Manga,
          files: [{ name: '000001.webp', size: 64 }],
        }),
      ).rejects.toThrow(RangeError);

      await expect(
        orchestrator.verifyChapterObjects({
          prefix,
          contentType: ContentType.Manga,
          files: [{ name: '../evil.webp', size: 64 }],
        }),
      ).rejects.toThrow(RangeError);

      await expect(
        orchestrator.verifyChapterObjects({
          prefix,
          contentType: ContentType.Manga,
          files: [{ name: '000001.webp', size: -1 }],
        }),
      ).rejects.toThrow(RangeError);
    });

    it('校验小说章节目录：精确统计多字节 Emoji 字数，并精准拦截缺索引/超 10MB/坏 JSON/坏 Schema/缺失插图', async () => {
      const storage = new InMemoryStoragePort();
      const orchestrator = createFastOrchestrator(storage);

      // 合法小说（含多字节 Emoji 与插图）
      const okPrefix = 'ExtractNovel/work-1/novel-ok/';
      const validJson = JSON.stringify([
        { type: 'text', content: '正文 内容\n🌸！' },
        { type: 'img', url: 'placeholder_1' },
      ]);
      const validIndexBytes = Buffer.byteLength(validJson, 'utf8');
      storage.seed(`${okPrefix}${NOVEL_INDEX_FILENAME}`, validJson, 'application/json');
      storage.seed(`${okPrefix}placeholder_1.webp`, new Uint8Array(500), 'image/webp');

      const okResult = await orchestrator.verifyChapterObjects({
        prefix: okPrefix,
        contentType: ContentType.Novel,
        files: [
          { name: NOVEL_INDEX_FILENAME, size: validIndexBytes },
          { name: 'placeholder_1.webp', size: 500 },
        ],
      });
      expect(okResult).toMatchObject({
        ok: true,
        totalBytes: validIndexBytes + 500,
        pageCount: null,
        wordCount: 6,
      });

      // 缺少 index.json
      const noIndexPrefix = 'ExtractNovel/work-1/novel-no-index/';
      storage.seed(`${noIndexPrefix}placeholder_1.webp`, new Uint8Array(10), 'image/webp');
      await expect(
        orchestrator.verifyChapterObjects({
          prefix: noIndexPrefix,
          contentType: ContentType.Novel,
          files: [{ name: 'placeholder_1.webp', size: 10 }],
        }),
      ).resolves.toMatchObject({ ok: false, reason: 'missing_novel_index' });

      // index.json 超过 10MB（借助 prefetchedObjects 避免分配 10MB 真实内存）
      const oversizedSize = NOVEL_INDEX_MAX_BYTES + 1;
      await expect(
        orchestrator.verifyChapterObjects({
          prefix: 'ExtractNovel/work-1/novel-oversize/',
          contentType: ContentType.Novel,
          files: [{ name: NOVEL_INDEX_FILENAME, size: oversizedSize }],
          prefetchedObjects: [
            {
              key: `ExtractNovel/work-1/novel-oversize/${NOVEL_INDEX_FILENAME}`,
              size: oversizedSize,
            },
          ],
        }),
      ).resolves.toMatchObject({ ok: false, reason: 'novel_index_too_large' });

      // 非法 JSON
      const badJsonPrefix = 'ExtractNovel/work-1/novel-bad-json/';
      const badJson = '{broken';
      storage.seed(`${badJsonPrefix}${NOVEL_INDEX_FILENAME}`, badJson);
      await expect(
        orchestrator.verifyChapterObjects({
          prefix: badJsonPrefix,
          contentType: ContentType.Novel,
          files: [{ name: NOVEL_INDEX_FILENAME, size: Buffer.byteLength(badJson, 'utf8') }],
        }),
      ).resolves.toMatchObject({ ok: false, reason: 'invalid_novel_index_json' });

      // 非法 Schema
      const badSchemaPrefix = 'ExtractNovel/work-1/novel-bad-schema/';
      const badSchema = JSON.stringify([{ type: 'unknown', content: 'abc' }]);
      storage.seed(`${badSchemaPrefix}${NOVEL_INDEX_FILENAME}`, badSchema);
      await expect(
        orchestrator.verifyChapterObjects({
          prefix: badSchemaPrefix,
          contentType: ContentType.Novel,
          files: [{ name: NOVEL_INDEX_FILENAME, size: Buffer.byteLength(badSchema, 'utf8') }],
        }),
      ).resolves.toMatchObject({ ok: false, reason: 'invalid_novel_index_schema' });

      // 引用不存在插图
      const missingImgPrefix = 'ExtractNovel/work-1/novel-missing-img/';
      const missingImgJson = JSON.stringify([
        { type: 'text', content: '正文' },
        { type: 'img', url: 'placeholder_99' },
      ]);
      storage.seed(`${missingImgPrefix}${NOVEL_INDEX_FILENAME}`, missingImgJson);
      await expect(
        orchestrator.verifyChapterObjects({
          prefix: missingImgPrefix,
          contentType: ContentType.Novel,
          files: [{ name: NOVEL_INDEX_FILENAME, size: Buffer.byteLength(missingImgJson, 'utf8') }],
        }),
      ).resolves.toMatchObject({
        ok: false,
        reason: 'missing_novel_image_ref',
        missingImageRefs: ['placeholder_99'],
      });
    });
  });

  describe('promoteChapter', () => {
    it('支持 sourceName -> targetName 重排映射复制并按并发上限控制并发度', async () => {
      const storage = new InMemoryStoragePort();
      const sourcePrefix = 'UploadStaging/unit-promote-1/';
      const destinationPrefix = 'ExtractManga/work-1/token-1/';

      const files: Array<PromoteFileMapping> = [
        { sourceName: 'raw-02.webp', targetName: '000001.webp', expectedSize: 10 },
        { sourceName: 'raw-01.webp', targetName: '000002.webp', expectedSize: 20 },
        { sourceName: 'raw-04.webp', targetName: '000003.webp', expectedSize: 30 },
        { sourceName: 'raw-03.webp', targetName: '000004.webp', expectedSize: 40 },
        { sourceName: 'raw-05.webp', targetName: '000005.webp', expectedSize: 50 },
      ];
      for (const file of files) {
        storage.seed(
          `${sourcePrefix}${file.sourceName}`,
          new Uint8Array(file.expectedSize).fill(7),
        );
      }

      let inFlight = 0;
      let maxInFlight = 0;
      storage.hooks.onCopyObject = async () => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await sleep(10);
        inFlight -= 1;
      };

      const progressEvents: Array<number> = [];
      const orchestrator = createFastOrchestrator(storage, { promoteConcurrency: 2 });
      const result = await orchestrator.promoteChapter({
        sourcePrefix,
        destinationPrefix,
        files,
        onProgress: (event) => {
          progressEvents.push(event.completedCount);
        },
      });

      expect(maxInFlight).toBe(2);
      expect(progressEvents).toEqual([1, 2, 3, 4, 5]);
      expect(result.totalBytes).toBe(150);
      expect(result.objects).toEqual([
        { key: `${destinationPrefix}000001.webp`, size: 10 },
        { key: `${destinationPrefix}000002.webp`, size: 20 },
        { key: `${destinationPrefix}000003.webp`, size: 30 },
        { key: `${destinationPrefix}000004.webp`, size: 40 },
        { key: `${destinationPrefix}000005.webp`, size: 50 },
      ]);
      expect(storage.getBytes(`${destinationPrefix}000001.webp`)?.byteLength).toBe(10);
      expect(storage.getBytes(`${destinationPrefix}000002.webp`)?.byteLength).toBe(20);
    });

    it('copyObject 瞬时失败经 p-retry 自动重试后成功', async () => {
      const storage = new InMemoryStoragePort();
      const sourcePrefix = 'UploadStaging/unit-retry-ok/';
      const destinationPrefix = 'ExtractManga/work-1/token-retry-ok/';
      storage.seed(`${sourcePrefix}000001.webp`, new Uint8Array(12));

      storage.hooks.onCopyObject = (_src, _dest, attempt) => {
        if (attempt <= 2) {
          throw new Error(`transient error #${attempt}`);
        }
      };

      const orchestrator = createFastOrchestrator(storage, { copyRetries: 2 });
      const result = await orchestrator.promoteChapter({
        sourcePrefix,
        destinationPrefix,
        files: [{ sourceName: '000001.webp', targetName: '000001.webp', expectedSize: 12 }],
      });

      expect(result.totalBytes).toBe(12);
      expect(storage.copyCalls).toHaveLength(3);
    });

    it('copyObject 抛出 COS 风格非 Error 纯对象时仍可正常重试，耗尽后保留原始 cause', async () => {
      const storage = new InMemoryStoragePort();
      const sourcePrefix = 'UploadStaging/unit-non-error-ok/';
      const destinationPrefix = 'ExtractManga/work-1/token-non-error-ok/';
      storage.seed(`${sourcePrefix}000001.webp`, new Uint8Array(12));

      const cos503 = { code: '503', statusCode: 503, message: 'Service Unavailable' };
      storage.hooks.onCopyObject = (_src, _dest, attempt) => {
        if (attempt <= 2) {
          // oxlint-disable-next-line typescript/only-throw-error -- 刻意模拟 cos-nodejs-sdk-v5 对网络/503 错误拒绝纯字面量对象的运行时行为
          throw cos503;
        }
      };

      const orchestrator = createFastOrchestrator(storage, { copyRetries: 2 });
      const result = await orchestrator.promoteChapter({
        sourcePrefix,
        destinationPrefix,
        files: [{ sourceName: '000001.webp', targetName: '000001.webp', expectedSize: 12 }],
      });
      expect(result.totalBytes).toBe(12);
      expect(storage.copyCalls).toHaveLength(3);

      // 持续拒绝纯对象耗尽全部重试后抛 PROMOTE_COPY_FAILED，并透传含原始对象的 Error cause
      const storageFail = new InMemoryStoragePort();
      storageFail.seed(`${sourcePrefix}000001.webp`, new Uint8Array(12));
      storageFail.hooks.onCopyObject = () => {
        // oxlint-disable-next-line typescript/only-throw-error -- 刻意模拟 cos-nodejs-sdk-v5 拒绝纯字面量对象
        throw cos503;
      };
      const failOrchestrator = createFastOrchestrator(storageFail, { copyRetries: 2 });

      let caught: unknown;
      try {
        await failOrchestrator.promoteChapter({
          sourcePrefix,
          destinationPrefix,
          files: [{ sourceName: '000001.webp', targetName: '000001.webp', expectedSize: 12 }],
        });
      } catch (error: unknown) {
        caught = error;
      }

      expect(storageFail.copyCalls).toHaveLength(3);
      expect(caught).toBeInstanceOf(UploadOrchestratorError);
      expect(caught).toMatchObject({
        code: UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_COPY_FAILED,
      });
      const rootCause: unknown = caught instanceof UploadOrchestratorError ? caught.cause : null;
      expect(rootCause).toBeInstanceOf(Error);
      expect(rootCause).toMatchObject({ cause: cos503 });
    });

    it('重试耗尽后中止未启动任务、等待在途任务退出且永不悬挂，抛 PROMOTE_COPY_FAILED', async () => {
      const storage = new InMemoryStoragePort();
      const sourcePrefix = 'UploadStaging/unit-retry-fail/';
      const destinationPrefix = 'ExtractManga/work-1/token-retry-fail/';

      const files: Array<PromoteFileMapping> = Array.from({ length: 12 }, (_, index) => {
        const name = `${String(index + 1).padStart(6, '0')}.webp`;
        storage.seed(`${sourcePrefix}${name}`, new Uint8Array(16));
        return { sourceName: name, targetName: name, expectedSize: 16 };
      });

      const rootCause = new Error('persistent COS 503');
      let inFlight = 0;
      storage.hooks.onCopyObject = async (src) => {
        inFlight += 1;
        try {
          if (src.endsWith('000001.webp')) {
            throw rootCause;
          }
          await sleep(15);
        } finally {
          inFlight -= 1;
        }
      };

      const orchestrator = createFastOrchestrator(storage, {
        promoteConcurrency: 3,
        copyRetries: 1,
      });

      let caught: unknown;
      try {
        await orchestrator.promoteChapter({
          sourcePrefix,
          destinationPrefix,
          files,
        });
      } catch (error: unknown) {
        caught = error;
      }

      expect(inFlight).toBe(0);
      expect(caught).toBeInstanceOf(UploadOrchestratorError);
      expect(caught).toMatchObject({
        code: UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_COPY_FAILED,
        cause: rootCause,
      });
      // 第 1 个文件重试 2 次 + 同批并发 2 个在途任务，其余未启动任务均被短路跳过
      expect(storage.copyCalls.length).toBeLessThan(files.length);
    });

    it('onProgress 抛出自定义错误时不重试并原样透传', async () => {
      const storage = new InMemoryStoragePort();
      const sourcePrefix = 'UploadStaging/unit-progress-err/';
      const destinationPrefix = 'ExtractManga/work-1/token-progress-err/';
      storage.seed(`${sourcePrefix}000001.webp`, new Uint8Array(10));
      storage.seed(`${sourcePrefix}000002.webp`, new Uint8Array(10));
      storage.seed(`${sourcePrefix}000003.webp`, new Uint8Array(10));

      const customConflictError = Object.assign(new Error('产物已被清理任务接管'), {
        code: 'UPLOAD_STATE_CONFLICT',
        status: 409,
      });
      const onProgress = vi.fn<() => Promise<void>>().mockRejectedValue(customConflictError);
      const orchestrator = createFastOrchestrator(storage, {
        promoteConcurrency: 1,
        copyRetries: 2,
      });

      let caught: unknown;
      try {
        await orchestrator.promoteChapter({
          sourcePrefix,
          destinationPrefix,
          files: [
            { sourceName: '000001.webp', targetName: '000001.webp', expectedSize: 10 },
            { sourceName: '000002.webp', targetName: '000002.webp', expectedSize: 10 },
            { sourceName: '000003.webp', targetName: '000003.webp', expectedSize: 10 },
          ],
          onProgress,
        });
      } catch (error: unknown) {
        caught = error;
      }

      expect(caught).toBe(customConflictError);
      expect(onProgress).toHaveBeenCalledTimes(1);
      expect(storage.copyCalls).toHaveLength(1);
    });

    it('外部 AbortSignal 取消时立即中止并透传取消原因', async () => {
      const storage = new InMemoryStoragePort();
      const sourcePrefix = 'UploadStaging/unit-abort/';
      const destinationPrefix = 'ExtractManga/work-1/token-abort/';
      storage.seed(`${sourcePrefix}000001.webp`, new Uint8Array(10));
      storage.seed(`${sourcePrefix}000002.webp`, new Uint8Array(10));

      const abortReason = new Error('caller cancelled');
      const external = new AbortController();
      storage.hooks.onCopyObject = async () => {
        external.abort(abortReason);
        await sleep(5);
      };

      const orchestrator = createFastOrchestrator(storage, { promoteConcurrency: 1 });
      await expect(
        orchestrator.promoteChapter({
          sourcePrefix,
          destinationPrefix,
          files: [
            { sourceName: '000001.webp', targetName: '000001.webp', expectedSize: 10 },
            { sourceName: '000002.webp', targetName: '000002.webp', expectedSize: 10 },
          ],
          signal: external.signal,
        }),
      ).rejects.toBe(abortReason);
      expect(storage.copyCalls).toHaveLength(1);
    });

    it('空映射或重复 targetName 立即抛 PROMOTE_INVALID_PLAN，目标目录二次核验失配抛 PROMOTE_VERIFICATION_FAILED', async () => {
      const storage = new InMemoryStoragePort();
      const sourcePrefix = 'UploadStaging/unit-plan/';
      const destinationPrefix = 'ExtractManga/work-1/token-plan/';
      storage.seed(`${sourcePrefix}a.webp`, new Uint8Array(10));
      storage.seed(`${sourcePrefix}b.webp`, new Uint8Array(10));

      const orchestrator = createFastOrchestrator(storage);

      await expect(
        orchestrator.promoteChapter({
          sourcePrefix,
          destinationPrefix,
          files: [],
        }),
      ).rejects.toMatchObject({
        code: UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_INVALID_PLAN,
      });

      await expect(
        orchestrator.promoteChapter({
          sourcePrefix,
          destinationPrefix,
          files: [
            { sourceName: 'a.webp', targetName: '000001.webp', expectedSize: 10 },
            { sourceName: 'b.webp', targetName: '000001.WEBP', expectedSize: 10 },
          ],
        }),
      ).rejects.toMatchObject({
        code: UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_INVALID_PLAN,
      });

      await expect(
        orchestrator.promoteChapter({
          sourcePrefix,
          destinationPrefix: sourcePrefix,
          files: [{ sourceName: 'a.webp', targetName: '000001.webp', expectedSize: 10 }],
        }),
      ).rejects.toMatchObject({
        code: UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_INVALID_PLAN,
      });

      // 模拟复制后目标对象大小被篡改，触发二次核验失败
      storage.hooks.onAfterCopyObject = (_src, dest, store) => {
        store.seed(dest, new Uint8Array(999));
      };
      await expect(
        orchestrator.promoteChapter({
          sourcePrefix,
          destinationPrefix,
          files: [{ sourceName: 'a.webp', targetName: '000001.webp', expectedSize: 10 }],
        }),
      ).rejects.toMatchObject({
        code: UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_VERIFICATION_FAILED,
        details: {
          destinationPrefix,
          mismatchedTargets: ['000001.webp'],
        },
      });
    });

    it('支持结合 preExistingFiles 联合核验拷贝旧页与直传新页，并拦截槽位冲突或缺失', async () => {
      const storage = new InMemoryStoragePort();
      const sourcePrefix = 'ExtractManga/work-1/old/';
      const destinationPrefix = 'ExtractManga/chapter-9/new/';
      storage.seed(`${sourcePrefix}000001.webp`, new Uint8Array(100), 'image/webp');
      storage.seed(`${sourcePrefix}000002.webp`, new Uint8Array(200), 'image/webp');
      storage.seed(`${destinationPrefix}000002.webp`, new Uint8Array(150), 'image/webp');

      const orchestrator = createFastOrchestrator(storage);

      // 槽位重名立即拒绝 PROMOTE_INVALID_PLAN
      await expect(
        orchestrator.promoteChapter({
          sourcePrefix,
          destinationPrefix,
          files: [{ sourceName: '000001.webp', targetName: '000002.webp', expectedSize: 100 }],
          preExistingFiles: [{ name: '000002.webp', size: 150 }],
        }),
      ).rejects.toMatchObject({ code: UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_INVALID_PLAN });

      // 合法计划：旧页拷贝到 000001 & 000003，直传新页已落位 000002，总大小 = 450
      const result = await orchestrator.promoteChapter({
        sourcePrefix,
        destinationPrefix,
        files: [
          { sourceName: '000001.webp', targetName: '000001.webp', expectedSize: 100 },
          { sourceName: '000002.webp', targetName: '000003.webp', expectedSize: 200 },
        ],
        preExistingFiles: [{ name: '000002.webp', size: 150 }],
      });
      expect(result.totalBytes).toBe(450);
      expect(result.objects).toHaveLength(3);

      // 缺失预置新页触发 PROMOTE_VERIFICATION_FAILED
      const destMissing = 'ExtractManga/chapter-9/missing/';
      await expect(
        orchestrator.promoteChapter({
          sourcePrefix,
          destinationPrefix: destMissing,
          files: [{ sourceName: '000001.webp', targetName: '000001.webp', expectedSize: 100 }],
          preExistingFiles: [{ name: '000002.webp', size: 150 }],
        }),
      ).rejects.toMatchObject({
        code: UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_VERIFICATION_FAILED,
        details: { missingTargets: ['000002.webp'] },
      });
    });
  });

  describe('verifySingleAsset', () => {
    it('区分存在匹配、缺失与大小不符三种结果', async () => {
      const storage = new InMemoryStoragePort();
      storage.seed('Cover/asset-1.webp', new Uint8Array(256), 'image/webp');
      const orchestrator = createFastOrchestrator(storage);

      const okResult = await orchestrator.verifySingleAsset('Cover/asset-1.webp', 256);
      expect(okResult).toMatchObject({
        ok: true,
        key: 'Cover/asset-1.webp',
        size: 256,
        contentType: 'image/webp',
      });

      await expect(orchestrator.verifySingleAsset('Cover/missing.webp', 256)).resolves.toEqual({
        ok: false,
        reason: 'missing',
        key: 'Cover/missing.webp',
        expectedSize: 256,
        actualSize: null,
      });

      await expect(orchestrator.verifySingleAsset('Cover/asset-1.webp', 512)).resolves.toEqual({
        ok: false,
        reason: 'size_mismatch',
        key: 'Cover/asset-1.webp',
        expectedSize: 512,
        actualSize: 256,
      });

      // 前导斜杠统一归一化，非法路径与负尺寸前置抛 RangeError
      await expect(
        orchestrator.verifySingleAsset('/Cover/asset-1.webp', 256),
      ).resolves.toMatchObject({
        ok: true,
        key: 'Cover/asset-1.webp',
        size: 256,
      });
      await expect(orchestrator.verifySingleAsset('../escape.webp', 256)).rejects.toThrow(
        RangeError,
      );
      await expect(orchestrator.verifySingleAsset('Cover/asset-1.webp', -1)).rejects.toThrow(
        RangeError,
      );
    });
  });

  describe('writeNovelIndex', () => {
    it('合法 blocks 写入 UTF-8 index.json 并返回精确字节长与字数', async () => {
      const storage = new InMemoryStoragePort();
      const orchestrator = createFastOrchestrator(storage);
      const prefix = 'ExtractNovel/work-1/token-write/';

      const result = await orchestrator.writeNovelIndex(
        prefix,
        [
          { type: 'text', content: '第一章 序幕🌸' },
          { type: 'img', url: 'placeholder_1' },
        ],
        new Set(['placeholder_1']),
      );

      const expectedText = JSON.stringify([
        { type: 'text', content: '第一章 序幕🌸' },
        { type: 'img', url: 'placeholder_1' },
      ]);
      expect(result).toEqual({
        ok: true,
        key: `${prefix}${NOVEL_INDEX_FILENAME}`,
        size: Buffer.byteLength(expectedText, 'utf8'),
        wordCount: 6,
      });
      expect(storage.getText(`${prefix}${NOVEL_INDEX_FILENAME}`)).toBe(expectedText);
      expect(storage.putCalls).toEqual([
        {
          key: `${prefix}${NOVEL_INDEX_FILENAME}`,
          contentType: 'application/json; charset=utf-8',
          size: Buffer.byteLength(expectedText, 'utf8'),
        },
      ]);
    });

    it('非法 Schema、缺失插图引用与超 10MB 上限均拒绝写入且不触发 putObject', async () => {
      const storage = new InMemoryStoragePort();
      const orchestrator = createFastOrchestrator(storage);
      const prefix = 'ExtractNovel/work-1/token-reject/';

      await expect(orchestrator.writeNovelIndex(prefix, [], new Set())).resolves.toMatchObject({
        ok: false,
        reason: 'invalid_schema',
      });
      await expect(
        orchestrator.writeNovelIndex(prefix, [{ type: 'img', url: '../invalid/path' }], new Set()),
      ).resolves.toMatchObject({ ok: false, reason: 'invalid_schema' });

      await expect(
        orchestrator.writeNovelIndex(
          prefix,
          [
            { type: 'text', content: '正文' },
            { type: 'img', url: 'placeholder_2' },
          ],
          new Set(['placeholder_1']),
        ),
      ).resolves.toMatchObject({
        ok: false,
        reason: 'missing_image_ref',
        missingImageRefs: ['placeholder_2'],
      });

      const largeChunk = '字'.repeat(1_200_000);
      await expect(
        orchestrator.writeNovelIndex(
          prefix,
          [
            { type: 'text', content: largeChunk },
            { type: 'text', content: largeChunk },
            { type: 'text', content: largeChunk },
          ],
          new Set(),
        ),
      ).resolves.toMatchObject({ ok: false, reason: 'index_too_large' });

      expect(storage.putCalls).toHaveLength(0);
    });
  });

  describe('deletePrefix', () => {
    it('空目录零调用 deleteObjects，2005 个对象按 1000/1000/5 顺序分批删除，中途失败立即中止', async () => {
      const storage = new InMemoryStoragePort();
      const orchestrator = createFastOrchestrator(storage);

      await orchestrator.deletePrefix('UploadStaging/empty/');
      expect(storage.deleteBatchCalls).toHaveLength(0);

      const largePrefix = 'UploadStaging/large/';
      for (let index = 0; index < 2005; index += 1) {
        storage.seed(`${largePrefix}${String(index).padStart(4, '0')}.webp`, new Uint8Array(1));
      }

      await orchestrator.deletePrefix(largePrefix);
      expect(storage.deleteBatchCalls.map((batch) => batch.length)).toEqual([1000, 1000, 5]);
      await expect(storage.listDirectoryObjects(largePrefix)).resolves.toEqual([]);

      // 中途第 2 批失败立即中止第 3 批
      const failPrefix = 'UploadStaging/fail-mid/';
      for (let index = 0; index < 2005; index += 1) {
        storage.seed(`${failPrefix}${String(index).padStart(4, '0')}.webp`, new Uint8Array(1));
      }
      storage.deleteBatchCalls.length = 0;
      storage.hooks.onDeleteObjects = (_keys, callIndex) => {
        if (callIndex === 2) {
          throw new Error('batch 2 failed');
        }
      };

      await expect(orchestrator.deletePrefix(failPrefix)).rejects.toThrow('batch 2 failed');
      expect(storage.deleteBatchCalls.map((batch) => batch.length)).toEqual([1000, 1000]);
    });
  });
});
