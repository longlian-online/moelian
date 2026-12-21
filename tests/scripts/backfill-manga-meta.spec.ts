import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

import { MangaPageDimensionsMapSchema, UPLOAD_LIMITS } from '@moelian/contracts/common';
import type { MangaPageDimensionsMap } from '@moelian/contracts/common';

import type {
  CosBackfillClient,
  CosByteRange,
  CosDirectoryEntry,
} from '../../scripts/backfill/manga-cos.mts';
import {
  backfillMangaResourceMeta,
  classifyMangaEntryFilename,
  normalizeDimensionsByOrientation,
  probeMangaPageDimensions,
} from '../../scripts/backfill/manga-meta.mts';

const createTestWebp = async (width: number, height: number): Promise<Buffer> =>
  sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 240, g: 240, b: 240 },
    },
  })
    .webp()
    .toBuffer();

describe('backfill-manga-meta', () => {
  it('按 EXIF orientation 5-8 交换宽高并保留正常方向', () => {
    expect(normalizeDimensionsByOrientation(800, 1200, undefined)).toEqual({
      width: 800,
      height: 1200,
    });
    expect(normalizeDimensionsByOrientation(800, 1200, 1)).toEqual({ width: 800, height: 1200 });
    expect(normalizeDimensionsByOrientation(800, 1200, 6)).toEqual({ width: 1200, height: 800 });
    expect(normalizeDimensionsByOrientation(800, 1200, 8)).toEqual({ width: 1200, height: 800 });
  });

  it('校验漫画画页文件名与扩展名并过滤非法文件', () => {
    expect(classifyMangaEntryFilename('000001.webp')).toBe('ok');
    expect(classifyMangaEntryFilename('0-0.jpg')).toBe('ok');
    expect(classifyMangaEntryFilename('01-2.PNG')).toBe('ok');
    expect(classifyMangaEntryFilename('index.json')).toBe('unsupported_extension');
    expect(classifyMangaEntryFilename('anim.gif')).toBe('unsupported_extension');
    expect(classifyMangaEntryFilename('.DS_Store')).toBe('invalid_filename');
    expect(classifyMangaEntryFilename('page 1 (copy).jpg')).toBe('invalid_filename');
  });

  it('按 64KB -> 256KB -> 全图分级探测尺寸，小图失败不重复请求', async () => {
    const requestedRanges: Array<CosByteRange | undefined> = [];
    const cos: CosBackfillClient = {
      async listDirectoryEntries() {
        return [];
      },
      async getObjectBytes(_key, range) {
        requestedRanges.push(range);
        if (range === undefined) {
          return Buffer.from('full-ok');
        }
        return Buffer.from(`range-${range.end}`);
      },
    };

    const entry: CosDirectoryEntry = {
      key: 'ExtractManga/ch1/000001.jpg',
      storageName: '000001.jpg',
      size: 500_000,
    };

    const result = await probeMangaPageDimensions(1, entry, cos, async (buf) => {
      if (buf.toString() === 'full-ok') {
        return { width: 1000, height: 1400, orientation: 6 };
      }
      throw new Error('incomplete header');
    });

    expect(requestedRanges).toEqual([
      { start: 0, end: 65_535 },
      { start: 0, end: 262_143 },
      undefined,
    ]);
    expect(result).toEqual({
      ok: true,
      mode: 'full',
      dimensions: { width: 1400, height: 1000 },
    });

    requestedRanges.length = 0;
    const smallBroken: CosDirectoryEntry = {
      key: 'ExtractManga/ch1/000002.jpg',
      storageName: '000002.jpg',
      size: 1024,
    };
    const smallResult = await probeMangaPageDimensions(1, smallBroken, cos, async () => {
      throw new Error('corrupt');
    });
    expect(requestedRanges).toEqual([{ start: 0, end: 1023 }]);
    expect(smallResult).toMatchObject({
      ok: false,
      skip: { reason: 'decode_failed' },
    });
  });

  it('单页非法文件名或超限宽高被隔离跳过，不毒害同章合法页并逐章落盘', async () => {
    const page1 = await createTestWebp(900, 1280);
    const page2 = await createTestWebp(1200, 800);
    const saved = new Map<number, MangaPageDimensionsMap>();
    const fetchedKeys: Array<string> = [];

    const cos: CosBackfillClient = {
      async listDirectoryEntries(prefix) {
        if (prefix === 'ExtractManga/ch-ok') {
          return [
            { key: 'ExtractManga/ch-ok/.DS_Store', storageName: '.DS_Store', size: 128 },
            { key: 'ExtractManga/ch-ok/0-0.webp', storageName: '0-0.webp', size: page1.length },
            { key: 'ExtractManga/ch-ok/0-1.webp', storageName: '0-1.webp', size: page2.length },
            { key: 'ExtractManga/ch-ok/0-2.jpg', storageName: '0-2.jpg', size: 2048 },
          ];
        }
        if (prefix === 'ExtractManga/ch-empty') {
          return [];
        }
        throw new Error('COS network error');
      },
      async getObjectBytes(key, range) {
        fetchedKeys.push(key);
        if (key.endsWith('0-0.webp')) {
          return range ? page1.subarray(range.start, range.end + 1) : page1;
        }
        if (key.endsWith('0-1.webp')) {
          return range ? page2.subarray(range.start, range.end + 1) : page2;
        }
        return Buffer.from('oversized-marker');
      },
    };

    const report = await backfillMangaResourceMeta(
      {
        cos,
        async listTargets() {
          return [
            { resourceId: 10, key: 'ExtractManga/ch-ok' },
            { resourceId: 11, key: 'ExtractManga/ch-empty' },
            { resourceId: 12, key: 'ExtractManga/ch-fail' },
          ];
        },
        async saveMeta(resourceId, pagesMeta) {
          saved.set(resourceId, pagesMeta);
          return true;
        },
        async readMetadata(buffer) {
          if (buffer.toString() === 'oversized-marker') {
            return { width: 800, height: UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE + 1 };
          }
          const meta = await sharp(buffer, { limitInputPixels: false }).metadata();
          return { width: meta.width, height: meta.height, orientation: meta.orientation };
        },
      },
      {
        dryRun: false,
        concurrency: 2,
        pageConcurrency: 2,
      },
    );

    expect(fetchedKeys).not.toContain('ExtractManga/ch-ok/.DS_Store');
    expect(report.inserted).toBe(1);
    expect(report.skippedEmpty).toBe(1);
    expect(report.failed).toBe(1);
    expect(report.validPages).toBe(2);
    expect(report.skippedPages).toBe(2);
    expect(report.anomalies.skippedPages.map((item) => item.reason).toSorted()).toEqual([
      'dimension_out_of_range',
      'invalid_filename',
    ]);

    const chapter10Meta = saved.get(10);
    expect(chapter10Meta).toEqual({
      '0-0.webp': { width: 900, height: 1280 },
      '0-1.webp': { width: 1200, height: 800 },
    });
    expect(MangaPageDimensionsMapSchema.parse(chapter10Meta)).toEqual(chapter10Meta);
  });

  it('dry-run 模式不写库，并发冲突返回 already_exists', async () => {
    const page = await createTestWebp(640, 960);
    const saveMeta = vi.fn<
      (resourceId: number, pagesMeta: MangaPageDimensionsMap) => Promise<boolean>
    >(async () => false);
    const cos: CosBackfillClient = {
      async listDirectoryEntries() {
        return [
          { key: 'ExtractManga/a/000001.webp', storageName: '000001.webp', size: page.length },
        ];
      },
      async getObjectBytes() {
        return page;
      },
    };

    const dryReport = await backfillMangaResourceMeta(
      {
        cos,
        async listTargets() {
          return [{ resourceId: 1, key: 'ExtractManga/a' }];
        },
        saveMeta,
      },
      { dryRun: true, concurrency: 1, pageConcurrency: 1 },
    );

    expect(dryReport.dryRunMatched).toBe(1);
    expect(dryReport.inserted).toBe(0);
    expect(saveMeta).not.toHaveBeenCalled();

    const conflictReport = await backfillMangaResourceMeta(
      {
        cos,
        async listTargets() {
          return [{ resourceId: 1, key: 'ExtractManga/a' }];
        },
        saveMeta,
      },
      { dryRun: false, concurrency: 1, pageConcurrency: 1 },
    );

    expect(conflictReport.inserted).toBe(0);
    expect(conflictReport.alreadyExists).toBe(1);
    expect(saveMeta).toHaveBeenCalledTimes(1);
  });
});
