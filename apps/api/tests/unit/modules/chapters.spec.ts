import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { AnalyticsMapper } from '#modules/analytics/analytics.mapper.ts';
import { AnalyticsRepository } from '#modules/analytics/analytics.repository.ts';
import { ChaptersMapper } from '#modules/chapters/chapters.mapper.ts';
import { ChaptersService } from '#modules/chapters/chapters.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { WorksMapper } from '#modules/works/works.mapper.ts';
import { WorksRepository } from '#modules/works/works.repository.ts';
import { WorksService } from '#modules/works/works.service.ts';
import {
  ContentType,
  LengthType,
  PublishStatus,
  ResourceStatus,
  ResourceType,
  SerialStatus,
} from '@moelian/db';
import { createUploadStorageOrchestrator } from '@moelian/upload-engine/server';
import type { UploadStorageOrchestrator } from '@moelian/upload-engine/server';

import { createFakeStorage, createInMemoryFakeStorage } from '../../helpers/fake-storage.ts';
import type { FakeStorage } from '../../helpers/fake-storage.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

describe('ChaptersService（8 端点、排章冲突、在线改字、联动上架与末章自动降级）', () => {
  let testDb: PgliteTestDb;
  let service: ChaptersService;
  let storage: FakeStorage;
  let orchestrator: UploadStorageOrchestrator;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    storage = createFakeStorage();
    orchestrator = createUploadStorageOrchestrator(storage, {
      copyRetryMinTimeoutMs: 0,
      copyRetryMaxTimeoutMs: 0,
    });
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    } as unknown as AppLoggerService;

    const resourceUrlService = new ResourceUrlService(storage);
    const resourcesService = new ResourcesService(
      testDb.db,
      storage,
      orchestrator,
      logger,
      resourceUrlService,
    );
    const analyticsQueryService = new AnalyticsQueryService(
      testDb.db,
      new AnalyticsRepository(testDb.db),
      new AnalyticsMapper(resourceUrlService),
    );
    const worksService = new WorksService(
      testDb.db,
      new WorksRepository(testDb.db),
      new WorksMapper(resourceUrlService),
      resourcesService,
      analyticsQueryService,
    );

    service = new ChaptersService(
      testDb.db,
      new ChaptersMapper(),
      storage,
      orchestrator,
      worksService,
      resourcesService,
      resourceUrlService,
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
    storage.listDirectoryObjects.mockResolvedValueOnce([
      { key: 'ExtractManga/w1/c1/000002.webp', size: 200 },
      { key: 'ExtractManga/w1/c1/000001.webp', size: 100 },
    ]);
    const mangaPreview = await service.preview(mangaChapter.id);
    expect(mangaPreview).toEqual({
      chapterId: mangaChapter.id,
      workId: draftWork.id,
      title: '第一话',
      contentType: ContentType.Manga,
      productId: mangaRes.id,
      pageCount: 2,
      urls: [
        'https://cdn.example.com/ExtractManga/w1/c1/000001.webp',
        'https://cdn.example.com/ExtractManga/w1/c1/000002.webp',
      ],
      pages: [
        {
          storageName: '000001.webp',
          url: 'https://cdn.example.com/ExtractManga/w1/c1/000001.webp',
          thumbnailUrl: 'https://cdn.example.com/ExtractManga/w1/c1/000001.webp',
          size: 100,
        },
        {
          storageName: '000002.webp',
          url: 'https://cdn.example.com/ExtractManga/w1/c1/000002.webp',
          thumbnailUrl: 'https://cdn.example.com/ExtractManga/w1/c1/000002.webp',
          size: 200,
        },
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
    storage.listDirectoryObjects.mockResolvedValueOnce([
      { key: 'ExtractNovel/w2/c1/index.json', size: 120 },
      { key: 'ExtractNovel/w2/c1/pic1.webp', size: 400 },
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
        {
          type: 'img',
          url: 'https://cdn.example.com/ExtractNovel/w2/c1/pic1.webp',
          imageKey: 'pic1',
        },
      ],
    });

    // 对象存储返回 null 时统一语义化为 RESOURCE_NOT_READY
    storage.readTextObject.mockResolvedValueOnce(null);
    storage.listDirectoryObjects.mockResolvedValueOnce([]);
    await expect(service.preview(novelChapter.id)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_READY',
      status: 409,
    });

    // 发布小说章后，公开阅读直出 blocks（剥离 imageKey）并透传成对宽高，同时读侧无损兼容历史完整 http(s):// 插图 URL 与单边缺失
    await testDb.db.chapter.update({
      where: { id: novelChapter.id },
      data: { status: PublishStatus.Published, published_at: new Date() },
    });
    const legacyBlocksJson = JSON.stringify([
      { type: 'text', content: '公开首段' },
      { type: 'img', url: 'pic1', width: 1080, height: 1520 },
      { type: 'img', url: 'https://legacy.cdn.example.com/old-pic.webp', width: 800 },
    ]);
    const novelDirObjects = [
      { key: 'ExtractNovel/w2/c1/index.json', size: 120 },
      { key: 'ExtractNovel/w2/c1/pic1.webp', size: 400 },
    ];
    storage.readTextObject.mockResolvedValueOnce(legacyBlocksJson);
    storage.listDirectoryObjects.mockResolvedValueOnce(novelDirObjects);
    const publicNovel = await service.getPublicContent(novelChapter.id);
    expect(publicNovel.novel).toEqual({
      blocks: [
        { type: 'text', content: '公开首段' },
        {
          type: 'img',
          url: 'https://cdn.example.com/ExtractNovel/w2/c1/pic1.webp',
          width: 1080,
          height: 1520,
        },
        { type: 'img', url: 'https://legacy.cdn.example.com/old-pic.webp' },
      ],
    });

    // 后台预览同样兼容历史完整 URL（不输出 imageKey），短名插图保留 imageKey 与成对宽高
    storage.readTextObject.mockResolvedValueOnce(legacyBlocksJson);
    storage.listDirectoryObjects.mockResolvedValueOnce(novelDirObjects);
    const legacyPreview = await service.preview(novelChapter.id);
    expect(legacyPreview).toMatchObject({
      contentType: ContentType.Novel,
      blocks: [
        { type: 'text', content: '公开首段' },
        {
          type: 'img',
          url: 'https://cdn.example.com/ExtractNovel/w2/c1/pic1.webp',
          imageKey: 'pic1',
          width: 1080,
          height: 1520,
        },
        { type: 'img', url: 'https://legacy.cdn.example.com/old-pic.webp' },
      ],
    });

    // 短名插图在目录中缺失时抛 RESOURCE_NOT_READY
    storage.readTextObject.mockResolvedValueOnce(
      JSON.stringify([{ type: 'img', url: 'missing_pic' }]),
    );
    storage.listDirectoryObjects.mockResolvedValueOnce([
      { key: 'ExtractNovel/w2/c1/index.json', size: 80 },
    ]);
    await expect(service.getPublicContent(novelChapter.id)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_READY',
      status: 409,
    });
  });

  it('覆盖改名互斥、reorder 防并发冲突、batchUpdateStatus/publishAll 联动与末章自动降级及 batchDelete', async () => {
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

    // 改名冲突互斥
    await expect(service.update(ch1.id, { title: '第二话' })).rejects.toMatchObject({
      code: 'CHAPTER_TITLE_CONFLICT',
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

  it('updateNovelIndex 写时复制替换产物、保留插图、释放旧资源，并拦截类型/缺失插图/并发修改冲突', async () => {
    const mangaWork = await seedWork(ContentType.Manga, '漫画作品', PublishStatus.Published);
    const mangaProd = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/w1/c1/',
        size: 100n,
        status: ResourceStatus.Active,
      },
    });
    const mangaChapter = await testDb.db.chapter.create({
      data: {
        work_id: mangaWork.id,
        sort_order: 1,
        title: '漫画第一话',
        page_count: 1,
        status: PublishStatus.Published,
        product_id: mangaProd.id,
        published_at: new Date(),
      },
    });

    await expect(
      service.updateNovelIndex(mangaChapter.id, {
        blocks: [{ type: 'text', content: '漫画不能改字' }],
      }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST', status: 400 });

    const novelWork = await seedWork(ContentType.Novel, '可改字小说', PublishStatus.Published);
    const emptyNovelChapter = await testDb.db.chapter.create({
      data: {
        work_id: novelWork.id,
        sort_order: 1,
        title: '无产物章',
        status: PublishStatus.Draft,
        product_id: null,
      },
    });
    await expect(
      service.updateNovelIndex(emptyNovelChapter.id, {
        blocks: [{ type: 'text', content: '正文' }],
      }),
    ).rejects.toMatchObject({ code: 'RESOURCE_NOT_READY', status: 409 });

    const oldPrefix = 'ExtractNovel/u1/v1/';
    const oldProd = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractNovel,
        key: oldPrefix,
        size: 520n,
        status: ResourceStatus.Active,
      },
    });
    const novelChapter = await testDb.db.chapter.create({
      data: {
        work_id: novelWork.id,
        sort_order: 2,
        title: '第一章',
        word_count: 10,
        status: PublishStatus.Published,
        product_id: oldProd.id,
        published_at: new Date(),
      },
    });

    const { storage: memStorage, objects } = createInMemoryFakeStorage([
      [
        `${oldPrefix}index.json`,
        new TextEncoder().encode(
          JSON.stringify([
            { type: 'text', content: '旧正文' },
            { type: 'img', url: 'placeholder_1', width: 1080, height: 1520 },
          ]),
        ),
      ],
      [`${oldPrefix}placeholder_1.webp`, new Uint8Array(400)],
    ]);
    storage.listDirectoryObjects.mockImplementation(memStorage.listDirectoryObjects);
    storage.readTextObject.mockImplementation(memStorage.readTextObject);
    storage.copyObject.mockImplementation(memStorage.copyObject);
    storage.putObject.mockImplementation(memStorage.putObject);

    await expect(
      service.updateNovelIndex(novelChapter.id, {
        blocks: [
          { type: 'text', content: '改正文' },
          { type: 'img', url: 'missing_img' },
        ],
      }),
    ).rejects.toMatchObject({ code: 'UPLOAD_PRODUCT_INVALID', status: 400 });

    // 客户端省略宽高提交时，服务端从旧 index.json 自动回填并保活历史插画尺寸
    const updated = await service.updateNovelIndex(novelChapter.id, {
      blocks: [
        { type: 'text', content: '修改后的 新正文' },
        { type: 'img', url: 'placeholder_1' },
      ],
    });
    expect(updated.chapterId).toBe(novelChapter.id);
    expect(updated.wordCount).toBe(7);
    expect(updated.productId).not.toBe(oldProd.id);

    const newProd = await testDb.db.resource.findUnique({ where: { id: updated.productId } });
    const releasedOld = await testDb.db.resource.findUnique({ where: { id: oldProd.id } });
    const freshChapter = await testDb.db.chapter.findUnique({ where: { id: novelChapter.id } });
    expect(newProd?.status).toBe(ResourceStatus.Active);
    expect(newProd?.key).toMatch(new RegExp(`^ExtractNovel/chapter-${novelChapter.id}/`));
    expect(objects.has(`${newProd?.key}placeholder_1.webp`)).toBe(true);
    expect(objects.has(`${newProd?.key}index.json`)).toBe(true);
    const savedIndexBytes = objects.get(`${newProd?.key}index.json`);
    expect(JSON.parse(new TextDecoder().decode(savedIndexBytes))).toEqual([
      { type: 'text', content: '修改后的 新正文' },
      { type: 'img', url: 'placeholder_1', width: 1080, height: 1520 },
    ]);
    expect(releasedOld?.status).toBe(ResourceStatus.Pending);
    expect(freshChapter?.product_id).toBe(updated.productId);
    expect(freshChapter?.word_count).toBe(7);

    // 模拟并发切换 product_id 导致事务内复检失配返回 409 UPLOAD_STATE_CONFLICT
    const concurrentProd = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractNovel,
        key: 'ExtractNovel/concurrent/v2/',
        size: 100n,
        status: ResourceStatus.Active,
      },
    });
    storage.putObject.mockImplementationOnce(async (key, body) => {
      const bytes =
        typeof body === 'string' ? new TextEncoder().encode(body) : new Uint8Array(body);
      objects.set(key, bytes);
      await testDb.db.chapter.update({
        where: { id: novelChapter.id },
        data: { product_id: concurrentProd.id },
      });
    });

    await expect(
      service.updateNovelIndex(novelChapter.id, {
        blocks: [{ type: 'text', content: '并发编辑正文' }],
      }),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT', status: 409 });
  });

  it('仅在已发布章节改名或公开章节顺序实际变化时刷新已发布作品 updated_at', async () => {
    const past = new Date('2025-01-01T00:00:00.000Z');
    const work = await seedWork(ContentType.Manga, '更新时间测试作品', PublishStatus.Published);
    const prod1 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/updated-at/c1/',
        size: 100n,
        status: ResourceStatus.Active,
      },
    });
    const prod2 = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/updated-at/c2/',
        size: 100n,
        status: ResourceStatus.Active,
      },
    });
    const ch1 = await testDb.db.chapter.create({
      data: {
        work_id: work.id,
        sort_order: 1,
        title: '第一话',
        status: PublishStatus.Published,
        product_id: prod1.id,
        published_at: past,
      },
    });
    const ch2 = await testDb.db.chapter.create({
      data: {
        work_id: work.id,
        sort_order: 2,
        title: '第二话',
        status: PublishStatus.Published,
        product_id: prod2.id,
        published_at: past,
      },
    });
    const draftCh = await testDb.db.chapter.create({
      data: {
        work_id: work.id,
        sort_order: 3,
        title: '草稿第三话',
        status: PublishStatus.Draft,
      },
    });

    const resetWorkUpdatedAt = async () => {
      await testDb.db.$executeRaw`UPDATE "Work" SET "updated_at" = ${past} WHERE "id" = ${work.id}`;
    };

    // 草稿改名、同名空操作或仅调整草稿位置均不刷新已发布作品 updated_at
    await resetWorkUpdatedAt();
    await service.update(draftCh.id, { title: '草稿第三话改' });
    await service.update(ch1.id, { title: '第一话' });
    await service.reorder(work.id, [draftCh.id, ch1.id, ch2.id]);
    expect(
      (await testDb.db.work.findUnique({ where: { id: work.id } }))?.updated_at.toISOString(),
    ).toBe(past.toISOString());

    // 已发布章节改名刷新作品 updated_at
    await service.update(ch1.id, { title: '第一话（修订）' });
    expect(
      (await testDb.db.work.findUnique({ where: { id: work.id } }))?.updated_at.getTime(),
    ).toBeGreaterThan(past.getTime());

    // 已发布章节相对顺序变化刷新作品 updated_at
    await resetWorkUpdatedAt();
    await service.reorder(work.id, [draftCh.id, ch2.id, ch1.id]);
    expect(
      (await testDb.db.work.findUnique({ where: { id: work.id } }))?.updated_at.getTime(),
    ).toBeGreaterThan(past.getTime());
  });

  it('投稿作品的章节不能通过官方章节写接口发布或改名', async () => {
    const submitter = await testDb.db.user.create({
      data: {
        nickname: '投稿作者',
        email: 'submitter-chapters@example.org',
        password_hash: 'unused-hash-placeholder',
        can_submit: true,
      },
    });
    const work = await testDb.db.work.create({
      data: {
        title: '投稿作品',
        content_type: ContentType.Novel,
        author: '投稿作者',
        description: '',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Draft,
        submitter_id: submitter.id,
      },
    });
    const product = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractNovel,
        key: 'ExtractNovel/submission/c1/',
        size: 12n,
        status: ResourceStatus.Active,
      },
    });
    const chapter = await testDb.db.chapter.create({
      data: {
        work_id: work.id,
        sort_order: 1,
        title: '第一章',
        status: PublishStatus.Draft,
        product_id: product.id,
        word_count: 12,
      },
    });

    await expect(service.update(chapter.id, { title: '第一章改' })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: '请通过投稿管理调整作品',
    });
    await expect(service.publishAll(work.id, { publishWork: true })).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: '请通过投稿管理调整作品',
    });
  });
});
