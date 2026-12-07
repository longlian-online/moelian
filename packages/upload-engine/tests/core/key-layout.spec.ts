import { describe, expect, it } from 'vitest';

import { AdminResourceUploadType, ContentType, UPLOAD_LIMITS } from '@moelian/contracts/common';

import {
  extractChapterPrefix,
  extractFileExtension,
  extractFileStem,
  extractMangaPrefix,
  extractNovelPrefix,
  formatMangaPageName,
  formatNovelImageName,
  formatNovelImageStem,
  isAllowedMangaExt,
  isAllowedNovelImageExt,
  isAllowedSingleAssetExt,
  isStagingPrefix,
  normalizeStorageKey,
  normalizeStoragePrefix,
  singleAssetObjectKey,
  stagingObjectKey,
  stagingPrefix,
} from '../../src/core/index.ts';

describe('key-layout', () => {
  it('正确归一化合法对象 Key 与目录 Prefix 并拦截路径遍历与非法段', () => {
    expect(normalizeStorageKey('ExtractManga/w1/tok1/000001.webp')).toBe(
      'ExtractManga/w1/tok1/000001.webp',
    );
    expect(normalizeStorageKey('/Cover/asset_1.webp')).toBe('Cover/asset_1.webp');

    expect(normalizeStoragePrefix('UploadStaging/unit-1')).toBe('UploadStaging/unit-1/');
    expect(normalizeStoragePrefix('/UploadStaging/unit-1/')).toBe('UploadStaging/unit-1/');
    expect(normalizeStoragePrefix('ExtractNovel/w1/t1/')).toBe('ExtractNovel/w1/t1/');

    const invalidKeys = [
      '',
      '/',
      'a/b/',
      '//a/b.webp',
      'a//b.webp',
      'a/../b.webp',
      'a/./b.webp',
      'a\\b.webp',
      'a\0b.webp',
    ];
    for (const invalidKey of invalidKeys) {
      expect(() => normalizeStorageKey(invalidKey)).toThrow(RangeError);
    }

    const invalidPrefixes = [
      '',
      '/',
      '//UploadStaging/u1/',
      'UploadStaging/u1//',
      'UploadStaging//u1/',
      'UploadStaging/../ExtractManga/',
      'UploadStaging/./u1/',
      'UploadStaging\\u1/',
      'UploadStaging/u1\0/',
    ];
    for (const invalidPrefix of invalidPrefixes) {
      expect(() => normalizeStoragePrefix(invalidPrefix)).toThrow(RangeError);
    }
  });

  it('isStagingPrefix 准确识别暂存子目录并安全拒绝根前缀与非法路径', () => {
    expect(isStagingPrefix('UploadStaging/unit-1/')).toBe(true);
    expect(isStagingPrefix('/UploadStaging/unit-1')).toBe(true);
    expect(isStagingPrefix('UploadStaging/batch-1/ch-1/')).toBe(true);

    expect(isStagingPrefix('UploadStaging/')).toBe(false);
    expect(isStagingPrefix('UploadStaging')).toBe(false);
    expect(isStagingPrefix('ExtractManga/w1/t1/')).toBe(false);
    expect(isStagingPrefix('UploadStaging/../ExtractManga/w1/')).toBe(false);
    expect(isStagingPrefix('')).toBe(false);
    expect(isStagingPrefix('UploadStaging\\unit-1/')).toBe(false);
  });

  it('构造暂存前缀、对象键、章节目录前缀与单图资源键并校验参数边界', () => {
    expect(stagingPrefix('unit_01-abc')).toBe('UploadStaging/unit_01-abc/');
    expect(stagingObjectKey('unit_01-abc', '000001.webp')).toBe(
      'UploadStaging/unit_01-abc/000001.webp',
    );
    expect(stagingObjectKey('unit_01-abc', 'index.json')).toBe(
      'UploadStaging/unit_01-abc/index.json',
    );

    expect(extractMangaPrefix('work-1', 'tok_2')).toBe('ExtractManga/work-1/tok_2/');
    expect(extractNovelPrefix('work-1', 'tok_2')).toBe('ExtractNovel/work-1/tok_2/');
    expect(extractChapterPrefix(ContentType.Manga, 'w1', 't1')).toBe('ExtractManga/w1/t1/');
    expect(extractChapterPrefix(ContentType.Novel, 'w1', 't1')).toBe('ExtractNovel/w1/t1/');

    expect(singleAssetObjectKey(AdminResourceUploadType.Cover, 'asset-1', 'WEBP')).toBe(
      'Cover/asset-1.webp',
    );
    expect(singleAssetObjectKey(AdminResourceUploadType.Avatar, 'asset_2', '  png ')).toBe(
      'Avatar/asset_2.png',
    );

    expect(() => stagingPrefix('../bad')).toThrow(RangeError);
    expect(() => stagingObjectKey('unit_01', '../000001.webp')).toThrow(RangeError);
    expect(() => stagingObjectKey('unit_01', 'bad.svg')).toThrow(RangeError);
    expect(() =>
      stagingObjectKey('unit_01', `${'a'.repeat(UPLOAD_LIMITS.MAX_STORAGE_FILE_NAME_LENGTH)}.webp`),
    ).toThrow(RangeError);
    expect(() => extractMangaPrefix('', 'tok')).toThrow(RangeError);
    expect(() => extractNovelPrefix('w1', 'bad/tok')).toThrow(RangeError);
    expect(() => singleAssetObjectKey(AdminResourceUploadType.Cover, 'a1', 'gif')).toThrow(
      RangeError,
    );
    expect(() => singleAssetObjectKey(AdminResourceUploadType.Cover, 'a1', 'bmp')).toThrow(
      RangeError,
    );
  });

  it('按 0-based 序号构造 6 位漫画页码与 1-based 小说插图命名并拦截越界序号', () => {
    expect(formatMangaPageName(0)).toBe('000001.webp');
    expect(formatMangaPageName(9, 'png')).toBe('000010.png');
    expect(formatMangaPageName(UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER - 1, 'avif')).toBe(
      '001000.avif',
    );

    expect(formatNovelImageStem(0)).toBe('placeholder_1');
    expect(formatNovelImageStem(11)).toBe('placeholder_12');
    expect(formatNovelImageName(0, 'png')).toBe('placeholder_1.png');
    expect(formatNovelImageName(2)).toBe('placeholder_3.webp');

    for (const invalidIndex of [-1, UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER, 1.5, Number.NaN]) {
      expect(() => formatMangaPageName(invalidIndex)).toThrow(RangeError);
      expect(() => formatNovelImageStem(invalidIndex)).toThrow(RangeError);
      expect(() => formatNovelImageName(invalidIndex)).toThrow(RangeError);
    }
  });

  it('准确提取文件名 stem/ext 并提供严格后缀类型守卫', () => {
    expect(extractFileStem('ExtractNovel/n1/fig-1.webp')).toBe('fig-1');
    expect(extractFileStem('ExtractNovel/n1/index.json')).toBe('index');
    expect(extractFileStem('a\\b\\a.b.webp')).toBe('a.b');
    expect(extractFileStem('.DS_Store')).toBe('.DS_Store');
    expect(extractFileStem('dir/.DS_Store')).toBe('.DS_Store');
    expect(extractFileStem('no-ext')).toBe('no-ext');
    expect(extractFileStem('')).toBe('');

    expect(extractFileExtension('ExtractNovel/n1/fig-1.WEBP')).toBe('webp');
    expect(extractFileExtension('a\\b\\a.b.PNG')).toBe('png');
    expect(extractFileExtension('.DS_Store')).toBe('');
    expect(extractFileExtension('trailing.')).toBe('');
    expect(extractFileExtension('no-ext')).toBe('');

    expect(isAllowedMangaExt('webp')).toBe(true);
    expect(isAllowedMangaExt('bmp')).toBe(true);
    expect(isAllowedMangaExt('gif')).toBe(false);
    expect(isAllowedMangaExt('WEBP')).toBe(false);

    expect(isAllowedNovelImageExt('gif')).toBe(true);
    expect(isAllowedNovelImageExt('json')).toBe(false);

    expect(isAllowedSingleAssetExt('avif')).toBe(true);
    expect(isAllowedSingleAssetExt('bmp')).toBe(false);
    expect(isAllowedSingleAssetExt('gif')).toBe(false);
  });
});
