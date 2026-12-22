import { describe, expect, it } from 'vitest';

import { ADMIN_RESOURCE_ALLOWED_EXTS, ADMIN_RESOURCE_MAX_BYTES } from '../src/admin';
import {
  ARCHIVE_ALLOWED_EXTS,
  ChapterUploadFileSchema,
  ChapterUploadFilesSchema,
  ContentType,
  hasIncompleteImageDimensions,
  IMAGE_COMPRESSION_PROFILES,
  ImageDimensionsSchema,
  ImageDimensionValueSchema,
  INCOMPLETE_IMAGE_DIMENSIONS_MESSAGE,
  isAllowedMangaExt,
  isAllowedNovelImageExt,
  isAllowedSingleAssetExt,
  isValidChapterUploadStorageName,
  MANGA_ALLOWED_EXTS,
  MangaPageDimensionsMapSchema,
  MangaPageDimensionsSchema,
  MangaPageDimensionValueSchema,
  MAX_IMAGE_CANVAS_EDGE,
  MAX_INT32,
  NOVEL_IMAGE_ALLOWED_EXTS,
  NOVEL_INDEX_MAX_BYTES,
  NOVEL_SOURCE_EXTS,
  SINGLE_ASSET_ALLOWED_EXTS,
  UPLOAD_FILE_NAME_PATTERN,
  UPLOAD_IDENTIFIER_PATTERN,
  UPLOAD_LIMITS,
  validateChapterUploadManifest,
} from '../src/common';
import { USER_AVATAR_SIDE } from '../src/user';

describe('upload common SSOT', () => {
  it('导出全部 17 项精确 UPLOAD_LIMITS 常量并与 MAX_INT32 派生保持一致', () => {
    expect(Object.keys(UPLOAD_LIMITS)).toHaveLength(17);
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
      MAX_ARCHIVE_NESTING_DEPTH: 2,
      MAX_ARCHIVE_UNCOMPRESSED_BYTES: 2 * 1024 * 1024 * 1024,
      MAX_ARCHIVE_COMPRESSION_RATIO: 100,
      MAX_IMAGE_CANVAS_EDGE: 16_383,
      MAX_IMAGE_FAST_PATH_PIXELS: 60_000_000,
      MAX_LONG_STRIP_SLICE_HEIGHT: 4000,
      MAX_IN_FLIGHT_DECODE_PIXELS: 80_000_000,
    });
  });

  it('导出 5 组格式白名单、真源后缀守卫并与 admin/resources.ts 共享真源', () => {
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
  });

  it('导出全站图片压缩策略真源 IMAGE_COMPRESSION_PROFILES 并派生 USER_AVATAR_SIDE', () => {
    expect(IMAGE_COMPRESSION_PROFILES).toEqual({
      workCover: { mode: 'contain', maxWidth: 556, maxHeight: 800, webpQuality: 82 },
      workDefaultCover: { mode: 'contain', maxWidth: 278, maxHeight: 400, webpQuality: 82 },
      tagCover: { mode: 'contain', maxWidth: 800, maxHeight: 600, webpQuality: 80 },
      adminAvatar: { mode: 'contain', maxWidth: 512, maxHeight: 512, webpQuality: 80 },
      mangaPage: {
        mode: 'manga',
        portraitMaxWidth: 1600,
        landscapeMaxWidth: 2400,
        landscapeMaxHeight: 1600,
        webpQuality: 85,
      },
      novelImage: { mode: 'long-edge', maxLongEdge: 2048, webpQuality: 85 },
      userAvatar: { mode: 'contain', maxWidth: 512, maxHeight: 512, webpQuality: 80 },
    });
    expect(USER_AVATAR_SIDE).toBe(IMAGE_COMPRESSION_PROFILES.userAvatar.maxWidth);
    expect(USER_AVATAR_SIDE).toBe(512);
  });

  it('校验 UPLOAD_IDENTIFIER_PATTERN 与 UPLOAD_FILE_NAME_PATTERN 边界', () => {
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
  });

  it('校验 ChapterUploadFileSchema、isValidChapterUploadStorageName 与 validateChapterUploadManifest', () => {
    expect(ChapterUploadFileSchema.parse({ storageName: '000001.webp', size: 128 })).toEqual({
      storageName: '000001.webp',
      size: 128,
    });
    expect(ChapterUploadFilesSchema.safeParse([]).success).toBe(false);

    expect(isValidChapterUploadStorageName(ContentType.Manga, '000001.webp')).toBe(true);
    expect(isValidChapterUploadStorageName(ContentType.Manga, '001000.png')).toBe(true);
    expect(isValidChapterUploadStorageName(ContentType.Manga, '000000.webp')).toBe(false);
    expect(isValidChapterUploadStorageName(ContentType.Manga, '001001.webp')).toBe(false);
    expect(isValidChapterUploadStorageName(ContentType.Manga, 'page_1.webp')).toBe(false);
    expect(isValidChapterUploadStorageName(ContentType.Manga, '000001.gif')).toBe(false);

    expect(isValidChapterUploadStorageName(ContentType.Novel, 'index.json')).toBe(true);
    expect(isValidChapterUploadStorageName(ContentType.Novel, 'placeholder_1.gif')).toBe(true);
    expect(isValidChapterUploadStorageName(ContentType.Novel, 'other.json')).toBe(false);
    expect(isValidChapterUploadStorageName(ContentType.Novel, '../index.json')).toBe(false);

    const validManga = validateChapterUploadManifest(ContentType.Manga, [
      { storageName: '000001.webp', size: 100 },
      { storageName: '000002.png', size: 250 },
    ]);
    expect(validManga).toEqual({ valid: true, issues: [], totalBytes: 350 });

    const nonConsecutive = validateChapterUploadManifest(ContentType.Manga, [
      { storageName: '000001.webp', size: 100 },
      { storageName: '000003.webp', size: 200 },
    ]);
    expect(nonConsecutive.valid).toBe(false);
    expect(nonConsecutive.issues[0]?.code).toBe('NON_CONSECUTIVE_MANGA_PAGES');

    const badMangaName = validateChapterUploadManifest(ContentType.Manga, [
      { storageName: 'page_01.webp', size: 100 },
    ]);
    expect(badMangaName.valid).toBe(false);
    expect(badMangaName.issues[0]?.code).toBe('INVALID_MANGA_PAGE_NAME');

    const duplicateStem = validateChapterUploadManifest(ContentType.Manga, [
      { storageName: '000001.webp', size: 100 },
      { storageName: '000001.png', size: 100 },
    ]);
    expect(duplicateStem.valid).toBe(false);
    expect(duplicateStem.issues.some((issue) => issue.code === 'DUPLICATE_FILE_STEM')).toBe(true);

    const tooLargeTotal = validateChapterUploadManifest(
      ContentType.Manga,
      Array.from({ length: 45 }, (_, index) => ({
        storageName: `${String(index + 1).padStart(6, '0')}.webp`,
        size: UPLOAD_LIMITS.MAX_FILE_BYTES,
      })),
    );
    expect(tooLargeTotal.valid).toBe(false);
    expect(tooLargeTotal.issues.some((issue) => issue.code === 'TOTAL_BYTES_EXCEEDED')).toBe(true);

    const validNovel = validateChapterUploadManifest(ContentType.Novel, [
      { storageName: 'index.json', size: 120 },
      { storageName: 'placeholder_1.gif', size: 400 },
    ]);
    expect(validNovel).toEqual({ valid: true, issues: [], totalBytes: 520 });

    const missingIndex = validateChapterUploadManifest(ContentType.Novel, [
      { storageName: 'placeholder_1.webp', size: 400 },
    ]);
    expect(missingIndex.valid).toBe(false);
    expect(missingIndex.issues[0]?.code).toBe('MISSING_NOVEL_INDEX');

    const extraJson = validateChapterUploadManifest(ContentType.Novel, [
      { storageName: 'index.json', size: 120 },
      { storageName: 'meta.json', size: 60 },
    ]);
    expect(extraJson.valid).toBe(false);
    expect(extraJson.issues[0]?.code).toBe('EXTRA_JSON_FILE');

    const oversizedIndex = validateChapterUploadManifest(ContentType.Novel, [
      { storageName: 'index.json', size: NOVEL_INDEX_MAX_BYTES + 1 },
    ]);
    expect(oversizedIndex.valid).toBe(false);
    expect(oversizedIndex.issues[0]?.code).toBe('NOVEL_INDEX_TOO_LARGE');

    expect(MangaPageDimensionValueSchema).toBe(ImageDimensionValueSchema);
    expect(MangaPageDimensionsSchema).toBe(ImageDimensionsSchema);
    expect(UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE).toBe(MAX_IMAGE_CANVAS_EDGE);
    expect(MangaPageDimensionsSchema.parse({ width: 1200, height: 1700 })).toEqual({
      width: 1200,
      height: 1700,
    });
    expect(MangaPageDimensionsSchema.safeParse({ width: 0, height: 1700 }).success).toBe(false);
    expect(
      MangaPageDimensionsSchema.safeParse({
        width: UPLOAD_LIMITS.MAX_IMAGE_CANVAS_EDGE + 1,
        height: 1000,
      }).success,
    ).toBe(false);

    expect(
      MangaPageDimensionsMapSchema.parse({
        '000001.webp': { width: 1200, height: 1700 },
        '000002.webp': { width: 800, height: 4000 },
      }),
    ).toEqual({
      '000001.webp': { width: 1200, height: 1700 },
      '000002.webp': { width: 800, height: 4000 },
    });
    expect(
      MangaPageDimensionsMapSchema.safeParse({
        '../bad.webp': { width: 100, height: 100 },
      }).success,
    ).toBe(false);

    expect(
      ChapterUploadFilesSchema.safeParse([
        { storageName: '000001.webp', size: 128, width: 1200, height: 1700 },
      ]).success,
    ).toBe(true);
    expect(
      ChapterUploadFilesSchema.safeParse([{ storageName: '000001.webp', size: 128, width: 1200 }])
        .success,
    ).toBe(false);

    expect(hasIncompleteImageDimensions({ width: 1200, height: 1700 })).toBe(false);
    expect(hasIncompleteImageDimensions({})).toBe(false);
    expect(hasIncompleteImageDimensions({ width: 1200 })).toBe(true);
    expect(hasIncompleteImageDimensions({ height: 1700 })).toBe(true);

    const incompleteDims = validateChapterUploadManifest(ContentType.Manga, [
      { storageName: '000001.webp', size: 100, width: 1200 },
    ]);
    expect(incompleteDims.valid).toBe(false);
    expect(incompleteDims.issues[0]?.code).toBe('INCOMPLETE_IMAGE_DIMENSIONS');
    expect(incompleteDims.issues[0]?.message).toBe(INCOMPLETE_IMAGE_DIMENSIONS_MESSAGE);
  });
});
