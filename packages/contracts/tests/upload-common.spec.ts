import { describe, expect, it } from 'vitest';

import {
  FILE_EXT_PATTERN as ADMIN_FILE_EXT_PATTERN,
  ADMIN_RESOURCE_ALLOWED_EXTS,
  ADMIN_RESOURCE_MAX_BYTES,
  AdminUploadBatchCreateBodySchema,
} from '../src/admin';
import {
  ARCHIVE_ALLOWED_EXTS,
  DAY_MS,
  FILE_EXT_PATTERN,
  isAllowedMangaExt,
  isAllowedNovelImageExt,
  isAllowedSingleAssetExt,
  MANGA_ALLOWED_EXTS,
  MAX_INT32,
  NOVEL_IMAGE_ALLOWED_EXTS,
  NOVEL_SOURCE_EXTS,
  SINGLE_ASSET_ALLOWED_EXTS,
  STAGING_FLAGGED_REASON_MAX_LENGTH,
  StagingFileEntrySchema,
  StagingFilesSchema,
  SUGGESTED_WORK_META_TEXT_MAX_LENGTH,
  SuggestedWorkMetaSchema,
  UPLOAD_FILE_NAME_PATTERN,
  UPLOAD_IDENTIFIER_PATTERN,
  UPLOAD_LIMITS,
  UPLOAD_RAW_NAME_MAX_LENGTH,
  UPLOAD_STAGING_PREFIX,
} from '../src/common';

describe('upload common SSOT', () => {
  it('导出全部 20 项精确 UPLOAD_LIMITS 常量并与 DAY_MS / MAX_INT32 派生保持一致', () => {
    expect(Object.keys(UPLOAD_LIMITS)).toHaveLength(20);
    expect(UPLOAD_LIMITS).toEqual({
      MAX_FILE_BYTES: 50 * 1024 * 1024,
      MAX_INPUT_FILE_BYTES: 512 * 1024 * 1024,
      MAX_SINGLE_ASSET_BYTES: 10 * 1024 * 1024,
      MAX_FILES_PER_CHAPTER: 1000,
      MAX_CHAPTERS_PER_IMPORT: 100,
      MAX_CHAPTER_TITLE_LENGTH: 128,
      MAX_STORAGE_FILE_NAME_LENGTH: 128,
      MAX_BATCH_FILES: 10_000,
      MAX_BATCH_BYTES: MAX_INT32,
      MANGA_PAGE_PAD_LENGTH: 6,
      STAGING_UPLOADING_TTL_MS: DAY_MS,
      STAGING_READY_TTL_MS: 14 * DAY_MS,
      STAGING_CLEANUP_GRACE_MS: 10 * 60 * 1000,
      MAX_ARCHIVE_NESTING_DEPTH: 2,
      MAX_ARCHIVE_UNCOMPRESSED_BYTES: 2 * 1024 * 1024 * 1024,
      MAX_ARCHIVE_COMPRESSION_RATIO: 100,
      MAX_IMAGE_CANVAS_EDGE: 16_383,
      MAX_IMAGE_FAST_PATH_PIXELS: 60_000_000,
      MAX_LONG_STRIP_SLICE_HEIGHT: 4000,
      MAX_IN_FLIGHT_DECODE_PIXELS: 80_000_000,
    });
    expect(UPLOAD_RAW_NAME_MAX_LENGTH).toBe(255);
    expect(STAGING_FLAGGED_REASON_MAX_LENGTH).toBe(64);
    expect(SUGGESTED_WORK_META_TEXT_MAX_LENGTH).toBe(128);
  });

  it('导出 5 组格式白名单、真源后缀守卫并与 admin/resources.ts 及 admin/upload-batches.ts 共享真源', () => {
    expect(MANGA_ALLOWED_EXTS).toEqual(['webp', 'png', 'jpg', 'jpeg', 'bmp', 'avif']);
    expect(NOVEL_IMAGE_ALLOWED_EXTS).toEqual(['webp', 'png', 'jpg', 'jpeg', 'gif', 'bmp', 'avif']);
    expect(SINGLE_ASSET_ALLOWED_EXTS).toEqual(['webp', 'png', 'jpg', 'jpeg', 'avif']);
    expect(NOVEL_SOURCE_EXTS).toEqual(['txt', 'docx', 'epub']);
    expect(ARCHIVE_ALLOWED_EXTS).toEqual(['zip', 'cbz']);

    expect(MANGA_ALLOWED_EXTS.every((ext) => isAllowedNovelImageExt(ext))).toBe(true);
    expect(NOVEL_IMAGE_ALLOWED_EXTS.length).toBeGreaterThan(MANGA_ALLOWED_EXTS.length);
    expect(isAllowedMangaExt('webp')).toBe(true);
    expect(isAllowedMangaExt('gif')).toBe(false);
    expect(isAllowedNovelImageExt('gif')).toBe(true);
    expect(isAllowedSingleAssetExt('avif')).toBe(true);
    expect(isAllowedSingleAssetExt('bmp')).toBe(false);

    expect(ADMIN_RESOURCE_ALLOWED_EXTS).toBe(SINGLE_ASSET_ALLOWED_EXTS);
    expect(ADMIN_RESOURCE_MAX_BYTES).toBe(UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES);
    expect(ADMIN_FILE_EXT_PATTERN).toBe(FILE_EXT_PATTERN);
    expect(UPLOAD_STAGING_PREFIX).toBe('UploadStaging/');
  });

  it('校验 UPLOAD_IDENTIFIER_PATTERN、UPLOAD_FILE_NAME_PATTERN 与 FILE_EXT_PATTERN 边界', () => {
    expect(UPLOAD_IDENTIFIER_PATTERN.test('unit_01-abc')).toBe(true);
    expect(UPLOAD_IDENTIFIER_PATTERN.test('a'.repeat(80))).toBe(true);
    expect(UPLOAD_IDENTIFIER_PATTERN.test('')).toBe(false);
    expect(UPLOAD_IDENTIFIER_PATTERN.test('a'.repeat(81))).toBe(false);
    expect(UPLOAD_IDENTIFIER_PATTERN.test('../escape')).toBe(false);
    expect(UPLOAD_IDENTIFIER_PATTERN.test('bad name')).toBe(false);

    expect(UPLOAD_FILE_NAME_PATTERN.test('000001.webp')).toBe(true);
    expect(UPLOAD_FILE_NAME_PATTERN.test('placeholder_1.GIF')).toBe(true);
    expect(UPLOAD_FILE_NAME_PATTERN.test('index.json')).toBe(true);
    expect(UPLOAD_FILE_NAME_PATTERN.test('cover-2.AVIF')).toBe(true);
    expect(UPLOAD_FILE_NAME_PATTERN.test('../000001.webp')).toBe(false);
    expect(UPLOAD_FILE_NAME_PATTERN.test('a.b.webp')).toBe(false);
    expect(UPLOAD_FILE_NAME_PATTERN.test('script.svg')).toBe(false);
    expect(UPLOAD_FILE_NAME_PATTERN.test('archive.zip')).toBe(false);
    expect(UPLOAD_FILE_NAME_PATTERN.test('.webp')).toBe(false);

    expect('000001.webp'.replace(FILE_EXT_PATTERN, '')).toBe('000001');
    expect('a.b.png'.replace(FILE_EXT_PATTERN, '')).toBe('a.b');
    expect('no-ext'.replace(FILE_EXT_PATTERN, '')).toBe('no-ext');
  });

  it('校验 StagingFileEntrySchema、StagingFilesSchema 与 SuggestedWorkMetaSchema 合法与非法边界', () => {
    const validEntry = {
      fileId: 'file_01',
      storageName: '000001.webp',
      originalName: '  001.jpg  ',
      size: 1024,
      width: 800,
      height: 1200,
      kept: true,
      flaggedReason: '  疑似招募或宣传尾页  ',
    };
    expect(StagingFileEntrySchema.parse(validEntry)).toEqual({
      fileId: 'file_01',
      storageName: '000001.webp',
      originalName: '001.jpg',
      size: 1024,
      width: 800,
      height: 1200,
      kept: true,
      flaggedReason: '疑似招募或宣传尾页',
    });

    expect(
      StagingFileEntrySchema.safeParse({
        ...validEntry,
        size: UPLOAD_LIMITS.MAX_FILE_BYTES + 1,
      }).success,
    ).toBe(false);
    expect(StagingFileEntrySchema.safeParse({ ...validEntry, size: 0 }).success).toBe(false);
    expect(
      StagingFileEntrySchema.safeParse({ ...validEntry, storageName: '../bad.webp' }).success,
    ).toBe(false);
    expect(
      StagingFileEntrySchema.safeParse({
        ...validEntry,
        storageName: `${'a'.repeat(UPLOAD_LIMITS.MAX_STORAGE_FILE_NAME_LENGTH)}.webp`,
      }).success,
    ).toBe(false);
    expect(StagingFileEntrySchema.safeParse({ ...validEntry, originalName: '   ' }).success).toBe(
      false,
    );
    expect(StagingFileEntrySchema.safeParse({ ...validEntry, flaggedReason: '   ' }).success).toBe(
      false,
    );
    expect(
      StagingFileEntrySchema.safeParse({
        ...validEntry,
        flaggedReason: 'x'.repeat(STAGING_FLAGGED_REASON_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);

    expect(StagingFilesSchema.safeParse([]).success).toBe(false);
    expect(StagingFilesSchema.parse([validEntry])).toHaveLength(1);

    expect(
      SuggestedWorkMetaSchema.parse({
        workTitle: '  某漫画  ',
        author: '  某作者  ',
        group: '  汉化工房九九组  ',
        rawSourceName: '  汉化工房九九组261202发布.zip  ',
      }),
    ).toEqual({
      workTitle: '某漫画',
      author: '某作者',
      group: '汉化工房九九组',
      rawSourceName: '汉化工房九九组261202发布.zip',
    });
    expect(SuggestedWorkMetaSchema.parse({})).toEqual({});
    expect(SuggestedWorkMetaSchema.safeParse({ workTitle: '   ' }).success).toBe(false);
    expect(
      SuggestedWorkMetaSchema.safeParse({
        workTitle: 'x'.repeat(SUGGESTED_WORK_META_TEXT_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
    expect(
      SuggestedWorkMetaSchema.safeParse({
        rawSourceName: 'x'.repeat(UPLOAD_RAW_NAME_MAX_LENGTH + 1),
      }).success,
    ).toBe(false);
  });

  it('保持 AdminUploadBatchCreateBodySchema 消费 UPLOAD_LIMITS 真源后的校验行为不变', () => {
    const validMangaBatch = AdminUploadBatchCreateBodySchema.parse({
      requestId: 'req-01',
      workId: 1,
      contentType: 'Manga',
      chapters: [
        {
          clientId: 'ch-1',
          title: '第一话',
          files: [
            { name: '000001.webp', size: 1024 },
            { name: '000002.png', size: 2048 },
          ],
        },
      ],
    });
    expect(validMangaBatch.chapters).toHaveLength(1);

    expect(
      AdminUploadBatchCreateBodySchema.safeParse({
        requestId: 'req-02',
        workId: 1,
        contentType: 'Manga',
        chapters: [
          {
            clientId: 'ch-1',
            title: '第一话',
            files: [{ name: '000002.webp', size: 1024 }],
          },
        ],
      }).success,
    ).toBe(false);
  });
});
