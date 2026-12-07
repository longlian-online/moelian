import { describe, expect, it } from 'vitest';

import {
  ContentType,
  countNovelWords,
  NOVEL_INDEX_FILENAME,
  NOVEL_INDEX_MAX_BYTES,
  UPLOAD_LIMITS,
} from '@moelian/contracts/common';
import type { StagingFileEntry } from '@moelian/contracts/common';

import {
  buildPromoteFilePlan,
  extractNovelImageStems,
  ManifestValidationError,
  parseAndValidateNovelIndex,
  utf8ByteLength,
  validateNovelIndexBlocks,
  validateStagingManifest,
} from '../../src/core/index.ts';

const createEntry = (overrides: Partial<StagingFileEntry> = {}): StagingFileEntry => ({
  fileId: 'f1',
  storageName: 'raw_01.webp',
  originalName: '001.jpg',
  size: 1024,
  kept: true,
  ...overrides,
});

describe('manifest', () => {
  it('utf8ByteLength 精确计算 ASCII、多字节中文与 4 字节代理对 Emoji 长度', () => {
    expect(utf8ByteLength('')).toBe(0);
    expect(utf8ByteLength('abc123')).toBe(6);
    expect(utf8ByteLength('é')).toBe(2);
    expect(utf8ByteLength('中文测试')).toBe(12);
    expect(utf8ByteLength('Hi 🌸 12')).toBe(10);
    expect(utf8ByteLength('\uD800')).toBe(3);
  });

  it('漫画清单在删页与拖拽重排后生成连续 6 位页码映射并保留各自后缀', () => {
    const files: ReadonlyArray<StagingFileEntry> = [
      createEntry({ fileId: 'p2', storageName: 'page_b.png', originalName: '002.png', size: 2048 }),
      createEntry({
        fileId: 'tail',
        storageName: '999_amor.jpg',
        originalName: '999-Amor_.jpg',
        size: 512,
        kept: false,
        flaggedReason: '疑似招募或宣传尾页',
      }),
      createEntry({
        fileId: 'p1',
        storageName: 'page_a.WEBP',
        originalName: '001.jpg',
        size: 1024,
      }),
    ];

    const validation = validateStagingManifest(ContentType.Manga, files);
    expect(validation).toEqual({
      valid: true,
      issues: [],
      totalBytes: 3072,
      keptCount: 2,
    });

    const plan = buildPromoteFilePlan(ContentType.Manga, files);
    expect(plan).toEqual({
      files: [
        { sourceName: 'page_b.png', targetName: '000001.png', expectedSize: 2048 },
        { sourceName: 'page_a.WEBP', targetName: '000002.webp', expectedSize: 1024 },
      ],
      totalBytes: 3072,
      pageCount: 2,
    });
  });

  it('漫画清单拒收空列表、超限文件数、全未保留、重复 ID/名/stem 及非法后缀', () => {
    expect(validateStagingManifest(ContentType.Manga, []).issues[0]?.code).toBe('EMPTY_FILES');

    const tooMany = Array.from({ length: UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER + 1 }, (_, index) =>
      createEntry({ fileId: `f${index}`, storageName: `p_${index}.webp` }),
    );
    expect(validateStagingManifest(ContentType.Manga, tooMany).issues[0]?.code).toBe(
      'TOO_MANY_FILES',
    );

    const allUnkept = [createEntry({ kept: false })];
    expect(validateStagingManifest(ContentType.Manga, allUnkept).issues.map((i) => i.code)).toEqual(
      ['NO_KEPT_FILES'],
    );
    expect(
      validateStagingManifest(ContentType.Manga, allUnkept, { requireKept: false }).valid,
    ).toBe(true);

    const duplicateCases = validateStagingManifest(ContentType.Manga, [
      createEntry({ fileId: 'dup', storageName: '000001.webp' }),
      createEntry({ fileId: 'dup', storageName: '000001.png' }),
      createEntry({ fileId: 'f3', storageName: '000001.WEBP' }),
      createEntry({ fileId: 'f4', storageName: 'anim.gif' }),
      createEntry({ fileId: 'f5', storageName: NOVEL_INDEX_FILENAME }),
    ]);
    expect(duplicateCases.valid).toBe(false);
    expect(duplicateCases.issues.map((issue) => issue.code)).toEqual([
      'DUPLICATE_FILE_ID',
      'DUPLICATE_FILE_STEM',
      'DUPLICATE_STORAGE_NAME',
      'DISALLOWED_EXTENSION',
      'DISALLOWED_EXTENSION',
    ]);

    const invalidEntries = validateStagingManifest(ContentType.Manga, [
      createEntry({ fileId: 'bad_size', size: 0 }),
      createEntry({ fileId: 'blank_orig', storageName: '000002.webp', originalName: '   ' }),
    ]);
    expect(invalidEntries.valid).toBe(false);
    expect(invalidEntries.issues.map((issue) => issue.code)).toEqual([
      'INVALID_ENTRY',
      'INVALID_ENTRY',
      'NO_KEPT_FILES',
    ]);

    let thrown: unknown;
    try {
      buildPromoteFilePlan(ContentType.Manga, allUnkept);
    } catch (error: unknown) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ManifestValidationError);
    const manifestError = thrown instanceof ManifestValidationError ? thrown : undefined;
    expect(manifestError?.name).toBe('ManifestValidationError');
    expect(manifestError?.issues.map((issue) => issue.code)).toEqual(['NO_KEPT_FILES']);
  });

  it('小说清单校验 index.json 必选/大小/保留态、禁止额外 json、保名转正与插图 stem 提取', () => {
    const validNovelFiles: ReadonlyArray<StagingFileEntry> = [
      createEntry({
        fileId: 'idx',
        storageName: NOVEL_INDEX_FILENAME,
        originalName: NOVEL_INDEX_FILENAME,
        size: 512,
      }),
      createEntry({
        fileId: 'img1',
        storageName: 'placeholder_1.gif',
        originalName: 'fig1.gif',
        size: 2048,
      }),
      createEntry({
        fileId: 'img2',
        storageName: 'placeholder_2.png',
        originalName: 'fig2.png',
        size: 1024,
        kept: false,
      }),
    ];

    expect(validateStagingManifest(ContentType.Novel, validNovelFiles)).toEqual({
      valid: true,
      issues: [],
      totalBytes: 2560,
      keptCount: 2,
    });

    expect(buildPromoteFilePlan(ContentType.Novel, validNovelFiles)).toEqual({
      files: [
        {
          sourceName: NOVEL_INDEX_FILENAME,
          targetName: NOVEL_INDEX_FILENAME,
          expectedSize: 512,
        },
        {
          sourceName: 'placeholder_1.gif',
          targetName: 'placeholder_1.gif',
          expectedSize: 2048,
        },
      ],
      totalBytes: 2560,
      pageCount: null,
    });

    expect([...extractNovelImageStems(validNovelFiles)]).toEqual(['placeholder_1']);

    const missingIndex = validateStagingManifest(ContentType.Novel, [
      createEntry({ fileId: 'img1', storageName: 'placeholder_1.webp' }),
    ]);
    expect(missingIndex.issues.map((i) => i.code)).toEqual(['MISSING_NOVEL_INDEX']);

    const badNovel = validateStagingManifest(ContentType.Novel, [
      createEntry({
        fileId: 'idx',
        storageName: NOVEL_INDEX_FILENAME,
        size: NOVEL_INDEX_MAX_BYTES + 1,
        kept: false,
      }),
      createEntry({ fileId: 'extra', storageName: 'meta.json', size: 100 }),
    ]);
    expect(badNovel.issues.map((i) => i.code)).toEqual([
      'NOVEL_INDEX_TOO_LARGE',
      'NOVEL_INDEX_NOT_KEPT',
      'EXTRA_JSON_FILE',
    ]);

    const uppercaseIndex = validateStagingManifest(ContentType.Novel, [
      createEntry({ fileId: 'idx_upper', storageName: 'INDEX.JSON', size: 256 }),
    ]);
    expect(uppercaseIndex.issues.map((i) => i.code)).toEqual([
      'EXTRA_JSON_FILE',
      'MISSING_NOVEL_INDEX',
    ]);

    const indexStemCollision = validateStagingManifest(ContentType.Novel, [
      createEntry({ fileId: 'idx', storageName: NOVEL_INDEX_FILENAME, size: 256 }),
      createEntry({ fileId: 'img', storageName: 'index.png', size: 512 }),
    ]);
    expect(indexStemCollision.issues.map((i) => i.code)).toEqual(['DUPLICATE_FILE_STEM']);
  });

  it('parseAndValidateNovelIndex 与 validateNovelIndexBlocks 校验 JSON、Schema、字节上限、插图闭合与字数', () => {
    const blocks = [
      { type: 'text', content: '  第一段\t文字\n  ' },
      { type: 'img', url: 'placeholder_1' },
      { type: 'text', content: 'Hi 🌸 12' },
      { type: 'img', url: 'placeholder_1' },
    ] as const;

    const valid = parseAndValidateNovelIndex(JSON.stringify(blocks), new Set(['placeholder_1']));
    expect(valid).toEqual({
      valid: true,
      blocks: [...blocks],
      wordCount: countNovelWords(blocks),
      byteLength: utf8ByteLength(JSON.stringify(blocks)),
      referencedImageStems: ['placeholder_1'],
    });
    expect(countNovelWords(blocks)).toBe(10);

    const invalidJson = parseAndValidateNovelIndex('{bad json', new Set());
    expect(invalidJson).toEqual({
      valid: false,
      code: 'INVALID_JSON',
      message: '小说索引格式错误',
    });

    const invalidSchema = validateNovelIndexBlocks([], new Set());
    expect(invalidSchema).toEqual({
      valid: false,
      code: 'INVALID_SCHEMA',
      message: '小说索引格式错误',
    });

    const missingRef = validateNovelIndexBlocks(
      [
        { type: 'text', content: '正文' },
        { type: 'img', url: 'placeholder_2' },
        { type: 'img', url: 'placeholder_1' },
        { type: 'img', url: 'placeholder_2' },
      ],
      new Set(['placeholder_1']),
    );
    expect(missingRef).toEqual({
      valid: false,
      code: 'MISSING_IMAGE_REF',
      message: '小说索引引用了不存在的插图',
      missingImageStems: ['placeholder_2'],
    });

    const oversizedRaw = 'a'.repeat(NOVEL_INDEX_MAX_BYTES + 1);
    expect(parseAndValidateNovelIndex(oversizedRaw, new Set())).toEqual({
      valid: false,
      code: 'INDEX_TOO_LARGE',
      message: '小说索引不能超过10MB',
    });

    const oversizedBlocks = Array.from({ length: 6 }, () => ({
      type: 'text',
      content: 'a'.repeat(1_800_000),
    }));
    expect(validateNovelIndexBlocks(oversizedBlocks, new Set())).toEqual({
      valid: false,
      code: 'INDEX_TOO_LARGE',
      message: '小说索引不能超过10MB',
    });
  });
});
