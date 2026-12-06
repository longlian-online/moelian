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
import { BATCH_INCLUDE, UploadsMapper } from '#modules/uploads/uploads.mapper.ts';
import { UploadsService } from '#modules/uploads/uploads.service.ts';
import { WorksMapper } from '#modules/works/works.mapper.ts';
import { WorksRepository } from '#modules/works/works.repository.ts';
import { WorksService } from '#modules/works/works.service.ts';
import { AdminUploadBatchCreateBodySchema } from '@moelian/contracts/admin';
import {
  AccountStatus,
  createPrismaClient,
  ResourceStatus,
  ResourceType,
  UploadBatchStatus,
} from '@moelian/db';
import type { DbClient } from '@moelian/db';

import { assertIsolatedTestDb, resetApiTestDatabase } from '../helpers/test-db.ts';

const TEST_DB_URL = process.env.API_TEST_DATABASE_URL?.trim();

describe.runIf(Boolean(TEST_DB_URL))('PostgreSQL 17 集成测试：上传批次并发锁与事务', () => {
  let db: DbClient;
  let uploadsService: UploadsService;
  let chaptersService: ChaptersService;
  let resourcesService: ResourcesService;
  let workId: number;
  let ownerId: number;

  beforeAll(async () => {
    const dbUrl = TEST_DB_URL ?? '';
    assertIsolatedTestDb(dbUrl);
    db = createPrismaClient({ connectionString: dbUrl });
    await db.$connect();

    const mockStorage = {
      getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
      deleteObject: vi.fn<() => Promise<void>>().mockResolvedValue(),
      deleteDirectory: vi.fn<() => Promise<void>>().mockResolvedValue(),
    } as unknown as ObjectStorageService;
    const mockLogger = {
      info: vi.fn<(...args: Array<unknown>) => void>(),
      warn: vi.fn<(...args: Array<unknown>) => void>(),
      error: vi.fn<(...args: Array<unknown>) => void>(),
    } as unknown as AppLoggerService;

    const resourceUrlService = new ResourceUrlService(mockStorage);
    resourcesService = new ResourcesService(db, mockStorage, mockLogger);
    const analyticsQueryService = new AnalyticsQueryService(
      db,
      new AnalyticsRepository(db),
      new AnalyticsMapper(resourceUrlService),
    );
    const tagsService = new TagsService(db, new TagsMapper(resourceUrlService), resourcesService);
    const worksService = new WorksService(
      db,
      new WorksRepository(db),
      new WorksMapper(resourceUrlService),
      resourcesService,
      tagsService,
      analyticsQueryService,
    );
    chaptersService = new ChaptersService(
      db,
      new ChaptersMapper(),
      mockStorage,
      worksService,
      resourcesService,
      analyticsQueryService,
    );
    uploadsService = new UploadsService(
      db,
      new UploadsMapper(),
      worksService,
      chaptersService,
      resourcesService,
      mockStorage,
      mockLogger,
    );
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  beforeEach(async () => {
    await resetApiTestDatabase(db);

    const owner = await db.admin.create({
      data: {
        username: 'upload_admin',
        nickname: '测试管理员',
        password: 'unused-hash-placeholder',
        status: AccountStatus.Active,
      },
    });
    ownerId = owner.id;

    const work = await db.work.create({
      data: {
        title: '上传并发测试作品',
        author: '测试作者',
        description: '测试简介',
        content_type: 'Manga',
        length_type: 'Short',
      },
    });
    workId = work.id;
  });

  const buildRequest = (requestId: string, titles: ReadonlyArray<string> = ['第一话', '第二话']) =>
    AdminUploadBatchCreateBodySchema.parse({
      requestId,
      workId,
      contentType: 'Manga',
      chapters: titles.map((title, index) => ({
        clientId: `c${index}`,
        title,
        files: [{ name: '000001.webp', size: 123 }],
      })),
    });

  it('同一 requestId 幂等复用批次，不同清单抛 REQUEST_ID_CONFLICT', async () => {
    const payload = buildRequest('req-idem');
    const first = await uploadsService.createUploadBatch(payload, ownerId);
    const second = await uploadsService.createUploadBatch(payload, ownerId);
    expect(second).toEqual(first);
    expect(await db.uploadBatch.count()).toBe(1);

    await expect(
      uploadsService.createUploadBatch(buildRequest('req-idem', ['不同标题']), ownerId),
    ).rejects.toMatchObject({ code: 'REQUEST_ID_CONFLICT' });
  });

  it('两个并发批次通过 Work FOR UPDATE 互不抢占预留排序序号', async () => {
    const [batchA, batchB] = await Promise.all([
      uploadsService.createUploadBatch(buildRequest('req-a', ['A']), ownerId),
      uploadsService.createUploadBatch(buildRequest('req-b', ['B']), ownerId),
    ]);

    const recordA = await db.uploadBatch.findUnique({
      where: { id: batchA.id },
      include: BATCH_INCLUDE,
    });
    const recordB = await db.uploadBatch.findUnique({
      where: { id: batchB.id },
      include: BATCH_INCLUDE,
    });
    const orders = [recordA?.chapters[0]?.sort_order, recordB?.chapters[0]?.sort_order].toSorted(
      (left, right) => (left ?? -1) - (right ?? -1),
    );
    expect(orders).toEqual([1, 2]);
  });

  it('章节改名不能占用上传批次预留标题，取消批次后立即释放', async () => {
    const existing = await db.chapter.create({
      data: {
        work_id: workId,
        sort_order: 1,
        title: '旧标题',
      },
    });

    await uploadsService.createUploadBatch(buildRequest('req-rename', ['预留标题']), ownerId);

    await expect(chaptersService.update(existing.id, { title: '预留标题' })).rejects.toMatchObject({
      code: 'CHAPTER_UPLOADING',
    });

    await uploadsService.cancelUploadBatch(workId, 'req-rename', ownerId);

    await chaptersService.update(existing.id, { title: '预留标题' });
    const updated = await db.chapter.findUnique({ where: { id: existing.id } });
    expect(updated?.title).toBe('预留标题');
  });

  it('同一章节并发重复确认只创建一个正式章节与一条启用资源并完结批次', async () => {
    const batch = await uploadsService.createUploadBatch(
      buildRequest('req-complete', ['一']),
      ownerId,
    );
    const candidate = await resourcesService.createProductCandidate(
      'Manga',
      `ExtractManga/${batch.id}/c0-final/`,
      123,
    );

    const [res1, res2] = await Promise.all([
      uploadsService.commitUploadedChapter(batch.id, 'c0', ownerId, candidate),
      uploadsService.commitUploadedChapter(batch.id, 'c0', ownerId, candidate),
    ]);

    expect(res1.chapterId).toBe(res2.chapterId);
    expect(await db.chapter.count()).toBe(1);
    expect(await db.resource.count({ where: { status: ResourceStatus.Active } })).toBe(1);
    expect((await db.uploadBatch.findUnique({ where: { id: batch.id } }))?.status).toBe(
      UploadBatchStatus.Completed,
    );
  });

  it('替换章节时若目标内容已并发变更则回滚，合法替换时保留最新章节标题并释放旧资源', async () => {
    const first = await uploadsService.createUploadBatch(
      buildRequest('req-first', ['原标题']),
      ownerId,
    );
    const oldCandidate = await resourcesService.createProductCandidate(
      'Manga',
      `ExtractManga/${first.id}/c0-old/`,
      123,
    );
    const { chapterId } = await uploadsService.commitUploadedChapter(
      first.id,
      'c0',
      ownerId,
      oldCandidate,
    );

    const stalePayload = buildRequest('req-replace-stale', ['原标题']);
    const staleChapter = stalePayload.chapters[0];
    if (!staleChapter) throw new Error('missing chapter');
    staleChapter.chapterId = chapterId;
    const staleBatch = await uploadsService.createUploadBatch(stalePayload, ownerId);
    const staleCandidate = await resourcesService.createProductCandidate(
      'Manga',
      `ExtractManga/${staleBatch.id}/c0-stale/`,
      123,
    );

    const concurrentResource = await db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/newer/',
        size: 1n,
        status: ResourceStatus.Active,
      },
    });
    await db.chapter.update({
      where: { id: chapterId },
      data: { product_id: concurrentResource.id },
    });

    await expect(
      uploadsService.commitUploadedChapter(staleBatch.id, 'c0', ownerId, staleCandidate),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT' });
    await uploadsService.cancelUploadBatch(workId, 'req-replace-stale', ownerId);

    const validPayload = buildRequest('req-replace-valid', ['原标题']);
    const validChapter = validPayload.chapters[0];
    if (!validChapter) throw new Error('missing chapter');
    validChapter.chapterId = chapterId;
    const validBatch = await uploadsService.createUploadBatch(validPayload, ownerId);
    const validCandidate = await resourcesService.createProductCandidate(
      'Manga',
      `ExtractManga/${validBatch.id}/c0-valid/`,
      123,
    );
    await db.chapter.update({
      where: { id: chapterId },
      data: { title: '更新后的元信息标题' },
    });

    await uploadsService.commitUploadedChapter(validBatch.id, 'c0', ownerId, validCandidate);
    expect((await db.chapter.findUnique({ where: { id: chapterId } }))?.title).toBe(
      '更新后的元信息标题',
    );
    expect((await db.resource.findUnique({ where: { id: concurrentResource.id } }))?.status).toBe(
      ResourceStatus.Pending,
    );
  });

  it('部分完成后过期批次进入待清理列表且后续确认返回 UPLOAD_BATCH_EXPIRED', async () => {
    const batch = await uploadsService.createUploadBatch(buildRequest('req-expire'), ownerId);
    const candidate = await resourcesService.createProductCandidate(
      'Manga',
      `ExtractManga/${batch.id}/c0-init/`,
      123,
    );
    await uploadsService.commitUploadedChapter(batch.id, 'c0', ownerId, candidate);

    await db.uploadBatch.update({
      where: { id: batch.id },
      data: { expires_at: new Date(0) },
    });

    const cleaned = await uploadsService.cleanExpiredUploads();
    expect(cleaned).toBe(1);
    const expiredBatch = await db.uploadBatch.findUnique({
      where: { id: batch.id },
      include: BATCH_INCLUDE,
    });
    expect(expiredBatch?.status).toBe(UploadBatchStatus.Expired);
    expect(expiredBatch?.cleaned_at).not.toBeNull();
    expect(
      expiredBatch?.chapters
        .filter((chapter) => chapter.chapter_id === null)
        .map((chapter) => chapter.client_id),
    ).toEqual(['c1']);

    await expect(
      uploadsService.commitUploadedChapter(batch.id, 'c1', ownerId, 0),
    ).rejects.toMatchObject({
      code: 'UPLOAD_BATCH_EXPIRED',
    });
  });

  it('过期资源清理抢占与候选产物启用原子互斥', async () => {
    const batch = await uploadsService.createUploadBatch(buildRequest('req-race', ['一']), ownerId);
    const candidate = await resourcesService.createProductCandidate(
      'Manga',
      `ExtractManga/${batch.id}/c0-candidate/`,
      123,
    );
    await db.resource.update({
      where: { id: candidate },
      data: { updated_at: new Date(0) },
    });

    const cutoff = new Date(Date.now() - 30 * 60 * 1000);
    const [claimed, completed] = await Promise.allSettled([
      resourcesService.claimExpired(candidate, cutoff, new Date()),
      uploadsService.commitUploadedChapter(batch.id, 'c0', ownerId, candidate),
    ]);

    expect(claimed.status).toBe('fulfilled');
    const wasClaimed = claimed.status === 'fulfilled' && claimed.value;
    const chapterCount = await db.chapter.count();
    const resourceStatus = (await db.resource.findUnique({ where: { id: candidate } }))?.status;

    expect({
      completedStatus: completed.status,
      outcome: wasClaimed ? chapterCount : resourceStatus,
    }).toEqual(
      wasClaimed
        ? { completedStatus: 'rejected', outcome: 0 }
        : { completedStatus: 'fulfilled', outcome: ResourceStatus.Active },
    );
  });
});
