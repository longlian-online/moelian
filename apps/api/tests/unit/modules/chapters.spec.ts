import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ContentType,
  LengthType,
  ResourceType,
  SerialStatus,
  Status,
  UploadBatchStatus,
} from '@moelian/db';

import type { CosService } from '../../../src/infra/cos/cos.service.ts';
import type { AppLoggerService } from '../../../src/infra/observability/logger.service.ts';
import { AnalyticsQueryService } from '../../../src/modules/analytics/analytics-query.service.ts';
import { AnalyticsMapper } from '../../../src/modules/analytics/analytics.mapper.ts';
import { AnalyticsRepository } from '../../../src/modules/analytics/analytics.repository.ts';
import { ChaptersMapper } from '../../../src/modules/chapters/chapters.mapper.ts';
import { ChaptersService } from '../../../src/modules/chapters/chapters.service.ts';
import { ResourceUrlService } from '../../../src/modules/resources/resource-url.service.ts';
import { ResourcesService } from '../../../src/modules/resources/resources.service.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

describe('ChaptersService（PGlite 真实 SQL 与窗口函数行为测试）', () => {
  let testDb: PgliteTestDb;
  let service: ChaptersService;
  let cos: {
    getPublicReadUrl: ReturnType<typeof vi.fn<(key: string) => string>>;
    getDirAllObjectUrls: ReturnType<typeof vi.fn<(prefix: string) => Promise<Array<string>>>>;
    getDirAllObjectUrlMap: ReturnType<
      typeof vi.fn<
        (prefix: string) => Promise<Array<{ readonly key: string; readonly url: string }>>
      >
    >;
  };

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    cos = {
      getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
      getDirAllObjectUrls: vi.fn<(prefix: string) => Promise<Array<string>>>(),
      getDirAllObjectUrlMap:
        vi.fn<(prefix: string) => Promise<Array<{ readonly key: string; readonly url: string }>>>(),
    };
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    } as unknown as AppLoggerService;

    const resourceUrlService = new ResourceUrlService(cos as unknown as CosService);
    const resourcesService = new ResourcesService(testDb.db, cos as unknown as CosService, logger);
    const analyticsQueryService = new AnalyticsQueryService(
      testDb.db,
      new AnalyticsRepository(testDb.db),
      new AnalyticsMapper(resourceUrlService),
    );
    service = new ChaptersService(
      testDb.db,
      new ChaptersMapper(),
      cos as unknown as CosService,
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

  const seedWork = (contentType: ContentType, title = '测试作品') =>
    testDb.db.work.create({
      data: {
        biz_no: `biz-${title}-${Math.random()}`,
        title,
        content_type: contentType,
        author: '作者',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: Status.Enable,
      },
    });

  it('公开阅读完整兼容漫画目录、新版小说 urlMap 与旧版小说 DOCX url 双格式', async () => {
    const mangaWork = await seedWork(ContentType.Manga, '漫画作品');
    const mangaRes = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/w1/c1/',
        name: 'c1',
        ext: '',
        size: 1024,
        status: Status.Enable,
        updated_at: new Date(),
      },
    });
    const mangaChapter = await testDb.db.chapter.create({
      data: {
        biz_no: 'ch-manga',
        work_id: mangaWork.id,
        no: 1,
        priority: 10,
        title: '第一话',
        content_type: ContentType.Manga,
        status: Status.Enable,
        product_id: mangaRes.id,
      },
    });

    cos.getDirAllObjectUrls.mockResolvedValueOnce([
      'https://cdn.example.com/ExtractManga/w1/c1/1.webp',
    ]);
    const mangaContent = await service.getPublicContent(mangaChapter.id);
    expect(mangaContent.contentType).toBe(ContentType.Manga);
    expect(mangaContent.manga?.urls).toEqual(['https://cdn.example.com/ExtractManga/w1/c1/1.webp']);

    const novelWork = await seedWork(ContentType.Novel, '小说作品');
    const novelProduct = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractNovel,
        key: 'ExtractNovel/w2/c1/',
        name: 'n1',
        ext: '',
        size: 1024,
        status: Status.Enable,
        updated_at: new Date(),
      },
    });
    const legacyDocx = await testDb.db.resource.create({
      data: {
        type: ResourceType.Novel,
        key: 'Novel/legacy.docx',
        name: 'legacy',
        ext: 'docx',
        size: 2048,
        status: Status.Enable,
        updated_at: new Date(),
      },
    });
    const newNovelChapter = await testDb.db.chapter.create({
      data: {
        biz_no: 'ch-novel-new',
        work_id: novelWork.id,
        no: 1,
        priority: 10,
        title: '新版第一章',
        content_type: ContentType.Novel,
        status: Status.Enable,
        product_id: novelProduct.id,
      },
    });
    const legacyNovelChapter = await testDb.db.chapter.create({
      data: {
        biz_no: 'ch-novel-old',
        work_id: novelWork.id,
        no: 2,
        priority: 20,
        title: '旧版第二章',
        content_type: ContentType.Novel,
        status: Status.Enable,
        content_id: legacyDocx.id,
      },
    });

    cos.getDirAllObjectUrlMap.mockResolvedValueOnce([
      { key: 'index', url: 'https://cdn.example.com/ExtractNovel/w2/c1/index.json' },
      { key: 'pic1', url: 'https://cdn.example.com/ExtractNovel/w2/c1/pic1.webp' },
    ]);
    const newNovelContent = await service.getPublicContent(newNovelChapter.id);
    expect(newNovelContent.novel?.urlMap).toEqual({
      index: 'https://cdn.example.com/ExtractNovel/w2/c1/index.json',
      pic1: 'https://cdn.example.com/ExtractNovel/w2/c1/pic1.webp',
    });

    const legacyNovelContent = await service.getPublicContent(legacyNovelChapter.id);
    expect(legacyNovelContent.novel?.url).toBe('https://cdn.example.com/Novel/legacy.docx');
  });

  it('上架校验 productReady、更新校验重名与上传预留冲突（CHAPTER_UPLOADING）、删除联动禁用资源', async () => {
    const mangaWork = await seedWork(ContentType.Manga, '校验作品');
    const contentRes = await testDb.db.resource.create({
      data: {
        type: ResourceType.Novel,
        key: 'Novel/old.docx',
        name: 'old',
        ext: 'docx',
        size: 100,
        status: Status.Enable,
        updated_at: new Date(),
      },
    });
    const productRes = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/ready/',
        name: 'ready',
        ext: '',
        size: 100,
        status: Status.Enable,
        updated_at: new Date(),
      },
    });

    const unreadyManga = await testDb.db.chapter.create({
      data: {
        biz_no: 'ch-unready',
        work_id: mangaWork.id,
        no: 1,
        priority: 10,
        title: '第一话',
        content_type: ContentType.Manga,
        status: Status.Disable,
        content_id: contentRes.id,
      },
    });
    const readyManga = await testDb.db.chapter.create({
      data: {
        biz_no: 'ch-ready',
        work_id: mangaWork.id,
        no: 2,
        priority: 20,
        title: '第二话',
        content_type: ContentType.Manga,
        status: Status.Disable,
        product_id: productRes.id,
      },
    });

    await expect(service.updateStatus(unreadyManga.id, Status.Enable)).rejects.toMatchObject({
      code: 'RESOURCE_NOT_READY',
      status: 409,
    });
    await service.updateStatus(readyManga.id, Status.Enable);
    expect((await testDb.db.chapter.findUnique({ where: { id: readyManga.id } }))?.status).toBe(
      Status.Enable,
    );

    // 重名校验
    await expect(
      service.update(unreadyManga.id, { priority: 15, title: '第二话' }),
    ).rejects.toMatchObject({ code: 'CHAPTER_TITLE_CONFLICT', status: 409 });

    // 待上传批次预留冲突校验
    await testDb.db.uploadBatch.create({
      data: {
        id: 'batch-reserve',
        request_id: 'req-reserve',
        owner_id: 1,
        work_id: mangaWork.id,
        content_type: ContentType.Manga,
        status: UploadBatchStatus.Pending,
        expires_at: new Date(Date.now() + 60_000),
        Chapters: {
          create: [
            {
              client_id: 'c1',
              title: '预留第三话',
              no: 3,
              prefix: 'UploadStaging/batch-reserve/c1/',
              files: [{ name: '000001.webp', size: 100 }],
            },
          ],
        },
      },
    });
    await expect(
      service.update(unreadyManga.id, { priority: 15, title: '预留第三话' }),
    ).rejects.toMatchObject({ code: 'CHAPTER_UPLOADING', status: 409 });

    await service.update(unreadyManga.id, { priority: 15, title: '改名第一话' });
    expect(await testDb.db.chapter.findUnique({ where: { id: unreadyManga.id } })).toMatchObject({
      title: '改名第一话',
      priority: 15,
    });

    const adminList = await service.listForAdmin({ page: 1, limit: 20, workId: mangaWork.id });
    expect(adminList.total).toBe(2);
    expect(adminList.items.find((item) => item.id === readyManga.id)?.productReady).toBe(true);
    expect(adminList.items.find((item) => item.id === unreadyManga.id)?.productReady).toBe(false);

    await service.delete(readyManga.id);
    expect(
      (await testDb.db.chapter.findUnique({ where: { id: readyManga.id } }))?.deleted_at,
    ).not.toBe(null);
    expect((await testDb.db.resource.findUnique({ where: { id: productRes.id } }))?.status).toBe(
      Status.Disable,
    );
  });

  it('真实窗口函数 SQL 验证 listLatestVisibleByWorkIds 与 publishAllReady 统计', async () => {
    const workA = await seedWork(ContentType.Manga, '作品A');
    const workB = await seedWork(ContentType.Novel, '作品B');
    const prodA = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/a/',
        name: 'a',
        ext: '',
        size: 100,
        status: Status.Enable,
        updated_at: new Date(),
      },
    });
    const prodB = await testDb.db.resource.create({
      data: {
        type: ResourceType.Novel,
        key: 'Novel/b.docx',
        name: 'b',
        ext: 'docx',
        size: 100,
        status: Status.Enable,
        updated_at: new Date(),
      },
    });

    await testDb.db.chapter.create({
      data: {
        biz_no: 'a-1',
        work_id: workA.id,
        no: 1,
        priority: 10,
        title: 'A1',
        content_type: ContentType.Manga,
        status: Status.Enable,
        product_id: prodA.id,
      },
    });
    const latestA = await testDb.db.chapter.create({
      data: {
        biz_no: 'a-2',
        work_id: workA.id,
        no: 2,
        priority: 20,
        title: 'A2',
        content_type: ContentType.Manga,
        status: Status.Enable,
      },
    });
    await testDb.db.chapter.create({
      data: {
        biz_no: 'a-3-disabled',
        work_id: workA.id,
        no: 3,
        priority: 30,
        title: 'A3',
        content_type: ContentType.Manga,
        status: Status.Disable,
      },
    });

    await testDb.db.chapter.createMany({
      data: [
        {
          biz_no: 'b-1-ready',
          work_id: workB.id,
          no: 1,
          priority: 10,
          title: 'B1',
          content_type: ContentType.Novel,
          status: Status.Disable,
          content_id: prodB.id,
        },
        {
          biz_no: 'b-2-unready',
          work_id: workB.id,
          no: 2,
          priority: 20,
          title: 'B2',
          content_type: ContentType.Novel,
          status: Status.Disable,
        },
      ],
    });

    const publishedB = await service.publishAllReady(workB.id);
    expect(publishedB).toEqual({ published: 1, skipped: 1 });
    await expect(service.publishAllReady(999_999)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });

    const latestByWorks = await service.listLatestVisibleByWorkIds([workA.id, workB.id]);
    const latestMap = new Map(latestByWorks.map((item) => [item.work_id, item.title]));
    expect(latestMap.get(workA.id)).toBe(latestA.title);
    expect(latestMap.get(workB.id)).toBe('B1');
  });
});
