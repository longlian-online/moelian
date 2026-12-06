import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import type { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { AnalyticsMapper } from '#modules/analytics/analytics.mapper.ts';
import { AnalyticsRepository } from '#modules/analytics/analytics.repository.ts';
import { ChaptersMapper } from '#modules/chapters/chapters.mapper.ts';
import { ChaptersService } from '#modules/chapters/chapters.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { TagsMapper } from '#modules/tags/tags.mapper.ts';
import { TagsService } from '#modules/tags/tags.service.ts';
import { WorksMapper } from '#modules/works/works.mapper.ts';
import { WorksRepository } from '#modules/works/works.repository.ts';
import { WorksService } from '#modules/works/works.service.ts';
import {
  AccountStatus,
  ContentType,
  LengthType,
  PublishStatus,
  ResourceStatus,
  ResourceType,
  SerialStatus,
  UploadBatchStatus,
} from '@moelian/db';

import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

describe('ChaptersService（7 端点、排章冲突、联动上架与末章自动降级）', () => {
  let testDb: PgliteTestDb;
  let service: ChaptersService;
  let storage: {
    getPublicReadUrl: ReturnType<typeof vi.fn<(key: string) => string>>;
    getDirAllObjectUrls: ReturnType<typeof vi.fn<(prefix: string) => Promise<Array<string>>>>;
    getDirAllObjectUrlMap: ReturnType<
      typeof vi.fn<
        (prefix: string) => Promise<Array<{ readonly key: string; readonly url: string }>>
      >
    >;
    readTextObject: ReturnType<
      typeof vi.fn<(key: string, maxBytes: number) => Promise<string | null>>
    >;
  };

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    storage = {
      getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
      getDirAllObjectUrls: vi.fn<(prefix: string) => Promise<Array<string>>>(),
      getDirAllObjectUrlMap:
        vi.fn<(prefix: string) => Promise<Array<{ readonly key: string; readonly url: string }>>>(),
      readTextObject: vi.fn<(key: string, maxBytes: number) => Promise<string | null>>(),
    };
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    } as unknown as AppLoggerService;

    const resourceUrlService = new ResourceUrlService(storage as unknown as ObjectStorageService);
    const resourcesService = new ResourcesService(
      testDb.db,
      storage as unknown as ObjectStorageService,
      logger,
    );
    const analyticsQueryService = new AnalyticsQueryService(
      testDb.db,
      new AnalyticsRepository(testDb.db),
      new AnalyticsMapper(resourceUrlService),
    );
    const tagsService = new TagsService(
      testDb.db,
      new TagsMapper(resourceUrlService),
      resourcesService,
    );
    const worksService = new WorksService(
      testDb.db,
      new WorksRepository(testDb.db),
      new WorksMapper(resourceUrlService),
      resourcesService,
      tagsService,
      analyticsQueryService,
    );

    service = new ChaptersService(
      testDb.db,
      new ChaptersMapper(),
      storage as unknown as ObjectStorageService,
      worksService,
      resourcesService,
      analyticsQueryService,
    );
  }, 30_000);

  beforeEach(async () => {
    vi.clearAllMocks();
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  const seedWork = (
    contentType: ContentType,
    title = '测试作品',
    status: PublishStatus = PublishStatus.Published,
  ) =>
    testDb.db.work.create({
      data: {
        title,
        content_type: contentType,
        author: '作者',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status,
      },
    });

  it('公开阅读校验作品 Published 状态并输出新结构，后台预览支持草稿与小说插图 URL 替换', async () => {
    const draftWork = await seedWork(ContentType.Manga, '草稿作品', PublishStatus.Draft);
    const mangaRes = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/w1/c1/',
        size: 1024n,
        status: ResourceStatus.Active,
      },
    });
    const mangaChapter = await testDb.db.chapter.create({
      data: {
        work_id: draftWork.id,
        sort_order: 1,
        page_count: 2,
        title: '第一话',
        status: PublishStatus.Published,
        product_id: mangaRes.id,
        published_at: new Date(),
      },
    });

    // 作品未上架时公开阅读返回 404
    await expect(service.getPublicContent(mangaChapter.id)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });

    // 后台预览不限作品/章节状态
    storage.getDirAllObjectUrls.mockResolvedValueOnce([
      'https://cdn.example.com/ExtractManga/w1/c1/000002.webp',
      'https://cdn.example.com/ExtractManga/w1/c1/000001.webp',
    ]);
    const mangaPreview = await service.preview(mangaChapter.id);
    expect(mangaPreview).toEqual({
      chapterId: mangaChapter.id,
      workId: draftWork.id,
      title: '第一话',
      contentType: ContentType.Manga,
      pageCount: 2,
      urls: [
        'https://cdn.example.com/ExtractManga/w1/c1/000001.webp',
        'https://cdn.example.com/ExtractManga/w1/c1/000002.webp',
      ],
    });

    const novelWork = await seedWork(ContentType.Novel, '小说作品', PublishStatus.Published);
    const novelProduct = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractNovel,
        key: 'ExtractNovel/w2/c1/',
        size: 1024n,
        status: ResourceStatus.Active,
      },
    });
    const novelChapter = await testDb.db.chapter.create({
      data: {
        work_id: novelWork.id,
        sort_order: 1,
        word_count: 1200,
        title: '草稿第一章',
        status: PublishStatus.Draft,
        product_id: novelProduct.id,
      },
    });
    storage.readTextObject.mockResolvedValueOnce(
      JSON.stringify([
        { type: 'text', content: '小说正文段落' },
        { type: 'img', url: 'pic1' },
      ]),
    );
    storage.getDirAllObjectUrlMap.mockResolvedValueOnce([
      { key: 'index', url: 'https://cdn.example.com/ExtractNovel/w2/c1/index.json' },
      { key: 'pic1', url: 'https://cdn.example.com/ExtractNovel/w2/c1/pic1.webp' },
    ]);

    const novelPreview = await service.preview(novelChapter.id);
    expect(novelPreview).toEqual({
      chapterId: novelChapter.id,
      workId: novelWork.id,
      title: '草稿第一章',
      contentType: ContentType.Novel,
      wordCount: 1200,
      blocks: [
        { type: 'text', content: '小说正文段落' },
        { type: 'img', url: 'https://cdn.example.com/ExtractNovel/w2/c1/pic1.webp' },
      ],
    });

    // 对象存储返回 null 时统一语义化为 RESOURCE_NOT_READY
    storage.readTextObject.mockResolvedValueOnce(null);
    storage.getDirAllObjectUrlMap.mockResolvedValueOnce([]);
    await expect(service.preview(novelChapter.id)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_READY',
      status: 409,
    });
  });

  it('覆盖改名互斥、reorder 防并发冲突、batchUpdateStatus/publishAll 联动与末章自动降级及 batchDelete', async () => {
    const owner = await testDb.db.admin.create({
      data: {
        username: 'chapter_owner',
        nickname: '章节操作员',
        password: 'hash',
        status: AccountStatus.Active,
      },
    });
    const work = await seedWork(ContentType.Manga, '编目作品', PublishStatus.Draft);
    const prod1 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/r1/',
        size: 100n,
        status: ResourceStatus.Active,
      },
    });
    const prod2 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/r2/',
        size: 100n,
        status: ResourceStatus.Active,
      },
    });

    const ch1 = await testDb.db.chapter.create({
      data: {
        work_id: work.id,
        sort_order: 1,
        title: '第一话',
        status: PublishStatus.Draft,
        product_id: prod1.id,
      },
    });
    const ch2 = await testDb.db.chapter.create({
      data: {
        work_id: work.id,
        sort_order: 2,
        title: '第二话',
        status: PublishStatus.Draft,
        product_id: prod2.id,
      },
    });
    const chUnready = await testDb.db.chapter.create({
      data: {
        work_id: work.id,
        sort_order: 3,
        title: '残章第三话',
        status: PublishStatus.Draft,
        product_id: null,
      },
    });

    // 无产物章预览与单批发布均抛 RESOURCE_NOT_READY
    await expect(service.preview(chUnready.id)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_READY',
      status: 409,
    });
    await expect(
      service.batchUpdateStatus(work.id, {
        chapterIds: [chUnready.id],
        status: PublishStatus.Published,
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_READY', status: 409 });

    // publishAll 跳过无产物残章并联动上架作品
    const pubAll = await service.publishAll(work.id, { publishWork: true });
    expect(pubAll).toMatchObject({
      affectedCount: 2,
      skippedCount: 1,
      workAutoUnpublished: false,
      workStatus: PublishStatus.Published,
    });
    expect(pubAll.lastChapterPublishedAt).not.toBeNull();

    // 记录首次发布时间，下架再发布不覆盖首次 published_at
    const firstPublishedAt = (await testDb.db.chapter.findUnique({ where: { id: ch1.id } }))
      ?.published_at;
    expect(firstPublishedAt).not.toBeNull();

    // 全部下架触发末章自动降级
    const unpublishedAll = await service.batchUpdateStatus(work.id, {
      chapterIds: [ch1.id, ch2.id],
      status: PublishStatus.Draft,
    });
    expect(unpublishedAll).toMatchObject({
      affectedCount: 2,
      skippedCount: 0,
      workAutoUnpublished: true,
      workStatus: PublishStatus.Draft,
      lastChapterPublishedAt: null,
    });

    // 再次发布 ch1，校验保留首次 published_at
    await service.batchUpdateStatus(work.id, {
      chapterIds: [ch1.id],
      status: PublishStatus.Published,
      publishWork: true,
    });
    expect(
      (await testDb.db.chapter.findUnique({ where: { id: ch1.id } }))?.published_at?.toISOString(),
    ).toBe(firstPublishedAt?.toISOString());

    // 排章集合不完整或含重复 ID 均抛 CHAPTER_ORDER_STALE
    await expect(service.reorder(work.id, [ch2.id, ch1.id])).rejects.toMatchObject({
      code: 'CHAPTER_ORDER_STALE',
      status: 409,
    });
    await expect(
      service.reorder(work.id, [chUnready.id, ch2.id, ch1.id, ch1.id]),
    ).rejects.toMatchObject({
      code: 'CHAPTER_ORDER_STALE',
      status: 409,
    });
    await service.reorder(work.id, [chUnready.id, ch2.id, ch1.id]);
    const listAsc = await service.listForAdmin(work.id, { order: 'asc' });
    expect(listAsc.items.map((item) => [item.id, item.sortOrder])).toEqual([
      [chUnready.id, 1],
      [ch2.id, 2],
      [ch1.id, 3],
    ]);

    // 改名冲突与上传预留互斥
    await expect(service.update(ch1.id, { title: '第二话' })).rejects.toMatchObject({
      code: 'CHAPTER_TITLE_CONFLICT',
      status: 409,
    });
    await testDb.db.uploadBatch.create({
      data: {
        id: randomUUID(),
        request_id: 'req-reserve',
        owner_id: owner.id,
        work_id: work.id,
        content_type: ContentType.Manga,
        status: UploadBatchStatus.Pending,
        expires_at: new Date(Date.now() + 60_000),
        chapters: {
          create: [
            {
              client_id: 'c1',
              title: '预留第四话',
              sort_order: 4,
              prefix: 'UploadStaging/reserve/c1/',
              files: [{ name: '000001.webp', size: 100 }],
            },
          ],
        },
      },
    });
    await expect(service.update(ch1.id, { title: '预留第四话' })).rejects.toMatchObject({
      code: 'CHAPTER_UPLOADING',
      status: 409,
    });

    // 批量删除最后一个已发布章节，释放产物并触发末章自动降级
    const deleted = await service.batchDelete(work.id, { chapterIds: [ch1.id] });
    expect(deleted).toEqual({
      deletedCount: 1,
      workAutoUnpublished: true,
      workStatus: PublishStatus.Draft,
      lastChapterPublishedAt: null,
    });
    expect((await testDb.db.resource.findUnique({ where: { id: prod1.id } }))?.status).toBe(
      ResourceStatus.Pending,
    );
  });
});
