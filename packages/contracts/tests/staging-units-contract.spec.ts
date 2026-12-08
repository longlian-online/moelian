import { describe, expect, it } from 'vitest';

import {
  AdminChapterPreviewNovelBlockSchema,
  AdminChapterUpdateNovelIndexBodySchema,
  AdminResourceVerifyOutputSchema,
  AdminStagingUnitBatchPromoteBodySchema,
  AdminStagingUnitCreateBodySchema,
  AdminStagingUnitListQuerySchema,
  AdminStagingUnitPromoteBodySchema,
  AdminStagingUnitUpdateBodySchema,
  AdminStagingUnitUpdateNovelIndexBodySchema,
} from '../src/admin';
import {
  ContentType,
  NOVEL_IMAGE_NAME_PATTERN,
  NOVEL_INDEX_MAX_BYTES,
  StagingUnitStatus,
  StagingUnitStatusSchema,
  UPLOAD_LIMITS,
} from '../src/common';

const SAMPLE_UUID_1 = '01950000-0000-7000-8000-000000000001';
const SAMPLE_UUID_2 = '01950000-0000-7000-8000-000000000002';

describe('staging units & expand contracts', () => {
  it('导出 StagingUnitStatus 5 态枚举与 NOVEL_IMAGE_NAME_PATTERN 真源', () => {
    expect(Object.values(StagingUnitStatus)).toEqual([
      'Uploading',
      'Ready',
      'Promoted',
      'Discarded',
      'Expired',
    ]);
    expect(StagingUnitStatusSchema.parse('Ready')).toBe('Ready');
    expect(NOVEL_IMAGE_NAME_PATTERN.test('placeholder_1')).toBe(true);
    expect(NOVEL_IMAGE_NAME_PATTERN.test('bad/name')).toBe(false);
  });

  it('create 校验漫画/小说文件清单、唯一性、同 stem 冲突与 workId/targetChapterId 依赖', () => {
    const validManga = AdminStagingUnitCreateBodySchema.parse({
      requestId: 'req-manga-1',
      batchKey: SAMPLE_UUID_1,
      sourceBundleName: '合集.zip',
      contentType: ContentType.Manga,
      title: '  第 1 话  ',
      files: [
        {
          fileId: 'p1',
          storageName: '000001.webp',
          originalName: '01.jpg',
          size: 1024,
          width: 800,
          height: 1200,
          kept: true,
        },
        {
          fileId: 'p2',
          storageName: '000002.webp',
          originalName: '999_credit.jpg',
          size: 512,
          kept: false,
          flaggedReason: 'suspicious_tail_name',
        },
      ],
    });
    expect(validManga.title).toBe('第 1 话');
    expect(validManga.sortHint).toBe(0);

    expect(
      AdminStagingUnitCreateBodySchema.safeParse({
        requestId: 'req-no-work',
        contentType: ContentType.Manga,
        targetChapterId: 12,
        title: '替换章',
        files: [
          {
            fileId: 'p1',
            storageName: '000001.webp',
            originalName: '01.jpg',
            size: 100,
            kept: true,
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      AdminStagingUnitCreateBodySchema.safeParse({
        requestId: 'req-dup-file-id',
        contentType: ContentType.Manga,
        title: '重复标识',
        files: [
          {
            fileId: 'p1',
            storageName: '000001.webp',
            originalName: '01.jpg',
            size: 100,
            kept: true,
          },
          {
            fileId: 'p1',
            storageName: '000002.webp',
            originalName: '02.jpg',
            size: 100,
            kept: true,
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      AdminStagingUnitCreateBodySchema.safeParse({
        requestId: 'req-dup-name-case',
        contentType: ContentType.Manga,
        title: '大小写重名',
        files: [
          {
            fileId: 'p1',
            storageName: 'Page1.webp',
            originalName: '01.jpg',
            size: 100,
            kept: true,
          },
          {
            fileId: 'p2',
            storageName: 'page1.WEBP',
            originalName: '02.jpg',
            size: 100,
            kept: true,
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      AdminStagingUnitCreateBodySchema.safeParse({
        requestId: 'req-manga-gif',
        contentType: ContentType.Manga,
        title: '漫画不允许 gif',
        files: [
          {
            fileId: 'p1',
            storageName: '000001.gif',
            originalName: '01.gif',
            size: 100,
            kept: true,
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      AdminStagingUnitCreateBodySchema.safeParse({
        requestId: 'req-manga-none-kept',
        contentType: ContentType.Manga,
        title: '全不保留',
        files: [
          {
            fileId: 'p1',
            storageName: '000001.webp',
            originalName: '01.jpg',
            size: 100,
            kept: false,
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      AdminStagingUnitCreateBodySchema.safeParse({
        requestId: 'req-novel-valid',
        contentType: ContentType.Novel,
        title: '第一章',
        files: [
          {
            fileId: 'idx',
            storageName: 'index.json',
            originalName: 'index.json',
            size: 256,
            kept: true,
          },
          {
            fileId: 'img1',
            storageName: 'placeholder_1.gif',
            originalName: '插图.gif',
            size: 2048,
            kept: true,
          },
        ],
      }).success,
    ).toBe(true);

    expect(
      AdminStagingUnitCreateBodySchema.safeParse({
        requestId: 'req-novel-missing-index',
        contentType: ContentType.Novel,
        title: '缺索引',
        files: [
          {
            fileId: 'img1',
            storageName: 'placeholder_1.webp',
            originalName: '1.webp',
            size: 1024,
            kept: true,
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      AdminStagingUnitCreateBodySchema.safeParse({
        requestId: 'req-novel-index-not-kept',
        contentType: ContentType.Novel,
        title: '索引不可取消保留',
        files: [
          {
            fileId: 'idx',
            storageName: 'index.json',
            originalName: 'index.json',
            size: 256,
            kept: false,
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      AdminStagingUnitCreateBodySchema.safeParse({
        requestId: 'req-novel-index-too-large',
        contentType: ContentType.Novel,
        title: '索引超大',
        files: [
          {
            fileId: 'idx',
            storageName: 'index.json',
            originalName: 'index.json',
            size: NOVEL_INDEX_MAX_BYTES + 1,
            kept: true,
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      AdminStagingUnitCreateBodySchema.safeParse({
        requestId: 'req-novel-dup-stem',
        contentType: ContentType.Novel,
        title: '插图同 stem 冲突',
        files: [
          {
            fileId: 'idx',
            storageName: 'index.json',
            originalName: 'index.json',
            size: 256,
            kept: true,
          },
          {
            fileId: 'img1',
            storageName: 'placeholder_1.webp',
            originalName: 'a.webp',
            size: 100,
            kept: true,
          },
          {
            fileId: 'img2',
            storageName: 'PLACEHOLDER_1.png',
            originalName: 'b.png',
            size: 100,
            kept: true,
          },
        ],
      }).success,
    ).toBe(false);
  });

  it('list 分页复用 page + limit 并严格拦截未知查询字段', () => {
    const defaults = AdminStagingUnitListQuerySchema.parse({});
    expect(defaults).toEqual({ page: 1, limit: 50 });

    const filtered = AdminStagingUnitListQuerySchema.parse({
      page: '2',
      limit: '100',
      status: 'Ready',
      contentType: 'Manga',
      workId: '7',
      unboundOnly: 'true',
      uploaderId: '3',
      batchKey: SAMPLE_UUID_1,
      q: '  第1话  ',
    });
    expect(filtered).toEqual({
      page: 2,
      limit: 100,
      status: 'Ready',
      contentType: 'Manga',
      workId: 7,
      unboundOnly: true,
      uploaderId: 3,
      batchKey: SAMPLE_UUID_1,
      q: '第1话',
    });

    expect(AdminStagingUnitListQuerySchema.safeParse({ pageSize: 20 }).success).toBe(false);
    expect(AdminStagingUnitListQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
  });

  it('update、updateNovelIndex、promote 与 batchPromote 边界校验生效', () => {
    expect(AdminStagingUnitUpdateBodySchema.safeParse({ version: 1 }).success).toBe(false);
    expect(
      AdminStagingUnitUpdateBodySchema.safeParse({
        version: 1,
        files: [
          { fileId: 'p1', kept: true },
          { fileId: 'p1', kept: false },
        ],
      }).success,
    ).toBe(false);
    expect(
      AdminStagingUnitUpdateBodySchema.safeParse({
        version: 2,
        workId: null,
        title: '改名后',
      }).success,
    ).toBe(true);

    expect(
      AdminStagingUnitUpdateNovelIndexBodySchema.safeParse({
        version: 1,
        blocks: [{ type: 'text', content: '正文' }],
      }).success,
    ).toBe(true);
    expect(
      AdminStagingUnitUpdateNovelIndexBodySchema.safeParse({
        version: 0,
        blocks: [{ type: 'text', content: '正文' }],
      }).success,
    ).toBe(false);

    const promoteParsed = AdminStagingUnitPromoteBodySchema.parse({
      version: 1,
      workId: 10,
    });
    expect(promoteParsed.autoPublish).toBe(false);
    expect(promoteParsed.publishWork).toBe(false);

    expect(
      AdminStagingUnitBatchPromoteBodySchema.safeParse({
        workId: 10,
        units: [
          { id: SAMPLE_UUID_1, version: 1 },
          { id: SAMPLE_UUID_1, version: 2 },
        ],
      }).success,
    ).toBe(false);
    expect(
      AdminStagingUnitBatchPromoteBodySchema.safeParse({
        workId: 10,
        units: Array.from({ length: UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT + 1 }, (_, i) => ({
          id: `01950000-0000-7000-8000-${String(i + 1).padStart(12, '0')}`,
          version: 1,
        })),
      }).success,
    ).toBe(false);
    expect(
      AdminStagingUnitBatchPromoteBodySchema.safeParse({
        workId: 10,
        units: [
          { id: SAMPLE_UUID_1, version: 1 },
          { id: SAMPLE_UUID_2, version: 2, title: '第二话' },
        ],
      }).success,
    ).toBe(true);
  });

  it('校验 resources.verify、chapters.updateNovelIndex 与 preview 可选 imageKey', () => {
    expect(
      AdminResourceVerifyOutputSchema.parse({
        id: 1,
        url: 'https://cdn.example.com/Cover/a.webp',
        verified: true,
      }).verified,
    ).toBe(true);

    expect(
      AdminChapterUpdateNovelIndexBodySchema.safeParse({
        blocks: [
          { type: 'text', content: '第一段' },
          { type: 'img', url: 'placeholder_1' },
        ],
      }).success,
    ).toBe(true);

    expect(
      AdminChapterPreviewNovelBlockSchema.parse({
        type: 'img',
        url: 'https://cdn.example.com/ExtractNovel/1/placeholder_1.webp',
      }),
    ).toEqual({
      type: 'img',
      url: 'https://cdn.example.com/ExtractNovel/1/placeholder_1.webp',
    });
    expect(
      AdminChapterPreviewNovelBlockSchema.parse({
        type: 'img',
        url: 'https://cdn.example.com/ExtractNovel/1/placeholder_1.webp',
        imageKey: 'placeholder_1',
      }),
    ).toEqual({
      type: 'img',
      url: 'https://cdn.example.com/ExtractNovel/1/placeholder_1.webp',
      imageKey: 'placeholder_1',
    });
    expect(
      AdminChapterPreviewNovelBlockSchema.safeParse({
        type: 'img',
        url: 'https://cdn.example.com/ExtractNovel/1/placeholder_1.webp',
        imageKey: 'bad/key',
      }).success,
    ).toBe(false);
  });
});
