import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { AnalyticsMapper } from '#modules/analytics/analytics.mapper.ts';
import { AnalyticsRepository } from '#modules/analytics/analytics.repository.ts';
import { ChaptersMapper } from '#modules/chapters/chapters.mapper.ts';
import { ChaptersService } from '#modules/chapters/chapters.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { TagsMapper } from '#modules/tags/tags.mapper.ts';
import { TagsService } from '#modules/tags/tags.service.ts';
import { StagingPromoteService } from '#modules/uploads/staging-promote.service.ts';
import { StagingUnitsService } from '#modules/uploads/staging-units.service.ts';
import { UploadsMapper } from '#modules/uploads/uploads.mapper.ts';
import { WorksMapper } from '#modules/works/works.mapper.ts';
import { WorksRepository } from '#modules/works/works.repository.ts';
import { WorksService } from '#modules/works/works.service.ts';
import { AdminStagingUnitCreateBodySchema } from '@moelian/contracts/admin';
import {
  AccountStatus,
  ContentType,
  createPrismaClient,
  LengthType,
  ResourceStatus,
  ResourceType,
  StagingUnitStatus,
} from '@moelian/db';
import type { DbClient } from '@moelian/db';
import { stagingPrefix } from '@moelian/upload-engine/core';
import { createUploadStorageOrchestrator } from '@moelian/upload-engine/server';

import { createInMemoryFakeStorage } from '../helpers/fake-storage.ts';
import { assertIsolatedTestDb, resetApiTestDatabase } from '../helpers/test-db.ts';

const TEST_DB_URL = process.env.API_TEST_DATABASE_URL?.trim();
const SAMPLE_IMAGE_BYTES = new Uint8Array(123).fill(7);
const EXPIRED_RESOURCE_CUTOFF_MS = 30 * 60 * 1000;

const buildCreateBody = (
  requestId: string,
  title: string,
  overrides?: { readonly workId?: number; readonly targetChapterId?: number },
) =>
  AdminStagingUnitCreateBodySchema.parse({
    requestId,
    contentType: ContentType.Manga,
    title,
    workId: overrides?.workId,
    targetChapterId: overrides?.targetChapterId,
    files: [
      {
        fileId: 'f1',
        storageName: '000001.webp',
        originalName: '001.webp',
        size: SAMPLE_IMAGE_BYTES.byteLength,
        kept: true,
      },
    ],
  });

describe.runIf(Boolean(TEST_DB_URL))('PostgreSQL 17 集成测试：StagingUnit 并发锁与乐观锁', () => {
  let db: DbClient;
  let stagingUnitsService: StagingUnitsService;
  let stagingPromoteService: StagingPromoteService;
  let resourcesService: ResourcesService;
  let objects: Map<string, Uint8Array>;
  let workId: number;
  let uploaderId: number;

  beforeAll(async () => {
    const dbUrl = TEST_DB_URL ?? '';
    assertIsolatedTestDb(dbUrl);
    db = createPrismaClient({ connectionString: dbUrl });
    await db.$connect();

    const inMemory = createInMemoryFakeStorage();
    objects = inMemory.objects;
    const storage = inMemory.storage;
    const orchestrator = createUploadStorageOrchestrator(storage, {
      copyRetryMinTimeoutMs: 0,
      copyRetryMaxTimeoutMs: 0,
    });
    const logger = {
      info: vi.fn<(...args: Array<unknown>) => void>(),
      warn: vi.fn<(...args: Array<unknown>) => void>(),
      error: vi.fn<(...args: Array<unknown>) => void>(),
      debug: vi.fn<(...args: Array<unknown>) => void>(),
    } as unknown as AppLoggerService;

    const resourceUrlService = new ResourceUrlService(storage);
    resourcesService = new ResourcesService(db, storage, orchestrator, logger);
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
    const chaptersService = new ChaptersService(
      db,
      new ChaptersMapper(),
      storage,
      orchestrator,
      worksService,
      resourcesService,
      resourceUrlService,
      analyticsQueryService,
    );
    stagingUnitsService = new StagingUnitsService(
      db,
      new UploadsMapper(),
      storage,
      orchestrator,
      logger,
    );
    stagingPromoteService = new StagingPromoteService(
      db,
      worksService,
      chaptersService,
      resourcesService,
      orchestrator,
    );
  });

  afterAll(async () => {
    await db.$disconnect();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    objects.clear();
    await resetApiTestDatabase(db);

    const uploader = await db.admin.create({
      data: {
        username: 'staging_admin',
        nickname: '测试站务',
        password: 'unused-hash-placeholder',
        status: AccountStatus.Active,
      },
    });
    uploaderId = uploader.id;

    const work = await db.work.create({
      data: {
        title: '暂存并发测试作品',
        author: '测试作者',
        description: '测试简介',
        content_type: ContentType.Manga,
        length_type: LengthType.Short,
      },
    });
    workId = work.id;
  });

  const createReadyUnit = async (
    requestId: string,
    title: string,
    overrides?: { readonly workId?: number; readonly targetChapterId?: number },
  ) => {
    const created = await stagingUnitsService.create(
      buildCreateBody(requestId, title, overrides),
      uploaderId,
    );
    objects.set(`${stagingPrefix(created.id)}000001.webp`, SAMPLE_IMAGE_BYTES);
    const sealed = await stagingUnitsService.seal(created.id);
    return { id: created.id, version: sealed.version };
  };

  it('同一 (uploader_id, request_id) 并发 create 幂等复用单条记录，不同载荷抛 409 REQUEST_ID_CONFLICT', async () => {
    const payload = buildCreateBody('req-idem-concurrent', '第一话', { workId });
    const [first, second] = await Promise.all([
      stagingUnitsService.create(payload, uploaderId),
      stagingUnitsService.create(payload, uploaderId),
    ]);

    expect(second.id).toBe(first.id);
    expect(second.version).toBe(first.version);
    expect(await db.stagingUnit.count()).toBe(1);

    await expect(
      stagingUnitsService.create(
        buildCreateBody('req-idem-concurrent', '不同标题', { workId }),
        uploaderId,
      ),
    ).rejects.toMatchObject({ code: 'REQUEST_ID_CONFLICT', status: 409 });
  });

  it('两名站务持同一 version 并发 update 同一 Ready 单元，严格 1 成功递增 version + 1 失败 409', async () => {
    const unit = await createReadyUnit('req-opt-lock', '原标题', { workId });

    const results = await Promise.allSettled([
      stagingUnitsService.update(unit.id, { version: unit.version, title: '站务甲标题' }),
      stagingUnitsService.update(unit.id, { version: unit.version, title: '站务乙标题' }),
    ]);

    const fulfilled = results.filter((item) => item.status === 'fulfilled');
    const rejected = results.filter((item) => item.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(fulfilled[0]?.value.version).toBe(unit.version + 1);
    expect(rejected[0]?.reason).toMatchObject({ code: 'UPLOAD_STATE_CONFLICT', status: 409 });

    const persisted = await db.stagingUnit.findUnique({ where: { id: unit.id } });
    expect(persisted?.version).toBe(unit.version + 1);
    expect(persisted?.title).toBe(fulfilled[0]?.value.title);
  });

  it('两个独立 Ready 暂存单元并发 promote 至同一 Work 无死锁并分配不冲突的 sort_order [1, 2]', async () => {
    const [unitA, unitB] = await Promise.all([
      createReadyUnit('req-promote-a', '并发第一话', { workId }),
      createReadyUnit('req-promote-b', '并发第二话', { workId }),
    ]);

    const [promotedA, promotedB] = await Promise.all([
      stagingPromoteService.promote(unitA.id, {
        version: unitA.version,
        workId,
        autoPublish: false,
        publishWork: false,
      }),
      stagingPromoteService.promote(unitB.id, {
        version: unitB.version,
        workId,
        autoPublish: false,
        publishWork: false,
      }),
    ]);

    expect(promotedA.chapterId).not.toBe(promotedB.chapterId);
    const chapters = await db.chapter.findMany({
      where: { work_id: workId, deleted_at: null },
      orderBy: { sort_order: 'asc' },
    });
    expect(chapters.map((chapter) => chapter.sort_order)).toEqual([1, 2]);
    expect(await db.stagingUnit.count({ where: { status: StagingUnitStatus.Promoted } })).toBe(2);
  });

  it('对同一 Ready 暂存单元并发 promote 两次只创建 1 个 Chapter 与 1 条 Active Resource', async () => {
    const unit = await createReadyUnit('req-double-promote', '单话转正', { workId });

    const results = await Promise.allSettled([
      stagingPromoteService.promote(unit.id, {
        version: unit.version,
        workId,
        autoPublish: false,
        publishWork: false,
      }),
      stagingPromoteService.promote(unit.id, {
        version: unit.version,
        workId,
        autoPublish: false,
        publishWork: false,
      }),
    ]);

    const fulfilled = results.filter((item) => item.status === 'fulfilled');
    const rejected = results.filter((item) => item.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0]?.reason).toMatchObject({ code: 'UPLOAD_STATE_CONFLICT', status: 409 });

    expect(await db.chapter.count({ where: { work_id: workId, deleted_at: null } })).toBe(1);
    expect(await db.resource.count({ where: { status: ResourceStatus.Active } })).toBe(1);
    expect((await db.stagingUnit.findUnique({ where: { id: unit.id } }))?.status).toBe(
      StagingUnitStatus.Promoted,
    );
  });

  it('单章替换检测 original_product_id 并发变更拦截 409，合法替换保留最新标题并释放旧 Resource', async () => {
    const initial = await createReadyUnit('req-init-ch', '原标题', { workId });
    const { chapterId } = await stagingPromoteService.promote(initial.id, {
      version: initial.version,
      workId,
      autoPublish: false,
      publishWork: false,
    });

    const staleReplace = await createReadyUnit('req-replace-stale', '原标题', {
      workId,
      targetChapterId: chapterId,
    });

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
      stagingPromoteService.promote(staleReplace.id, {
        version: staleReplace.version,
        workId,
        autoPublish: false,
        publishWork: false,
      }),
    ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT', status: 409 });

    const validReplace = await createReadyUnit('req-replace-valid', '原标题', {
      workId,
      targetChapterId: chapterId,
    });
    await db.chapter.update({
      where: { id: chapterId },
      data: { title: '更新后的元信息标题' },
    });

    await stagingPromoteService.promote(validReplace.id, {
      version: validReplace.version,
      workId,
      autoPublish: false,
      publishWork: false,
    });

    const updatedChapter = await db.chapter.findUnique({ where: { id: chapterId } });
    expect(updatedChapter?.title).toBe('更新后的元信息标题');
    expect(updatedChapter?.product_id).not.toBe(concurrentResource.id);
    expect((await db.resource.findUnique({ where: { id: concurrentResource.id } }))?.status).toBe(
      ResourceStatus.Pending,
    );
  });

  it('ResourcesService.claimExpired 与 StagingPromoteService.promote 并发争抢同一候选 Resource 严格原子互斥', async () => {
    const unit = await createReadyUnit('req-resource-race', '候选争抢话', { workId });
    const cutoff = new Date(Date.now() - EXPIRED_RESOURCE_CUTOFF_MS);

    const originalCopy = resourcesService.copyToProductCandidate.bind(resourcesService);
    const raceState: { candidateId: number; claimPromise: Promise<boolean> | null } = {
      candidateId: 0,
      claimPromise: null,
    };

    vi.spyOn(resourcesService, 'copyToProductCandidate').mockImplementation(
      async (candidateId, input) => {
        const result = await originalCopy(candidateId, input);
        raceState.candidateId = candidateId;
        await db.resource.update({
          where: { id: candidateId },
          data: { updated_at: new Date(0) },
        });
        raceState.claimPromise = resourcesService.claimExpired(candidateId, cutoff, new Date());
        return result;
      },
    );

    const promoteOutcome = await stagingPromoteService
      .promote(unit.id, {
        version: unit.version,
        workId,
        autoPublish: false,
        publishWork: false,
      })
      .then(
        (value) => ({ status: 'fulfilled' as const, value }),
        (reason: unknown) => ({ status: 'rejected' as const, reason }),
      );
    expect(raceState.candidateId).toBeGreaterThan(0);
    expect(raceState.claimPromise).not.toBeNull();
    const wasClaimed = raceState.claimPromise !== null ? await raceState.claimPromise : false;

    const chapterCount = await db.chapter.count({ where: { work_id: workId, deleted_at: null } });
    const candidateResource = await db.resource.findUnique({
      where: { id: raceState.candidateId },
    });

    expect({
      promoteStatus: promoteOutcome.status,
      chapterCount,
      resourceStatus: candidateResource?.status,
      hasCleanupClaim: candidateResource?.cleanup_claimed_at !== null,
      rejectionCode:
        promoteOutcome.status === 'rejected' &&
        typeof promoteOutcome.reason === 'object' &&
        promoteOutcome.reason !== null &&
        'code' in promoteOutcome.reason
          ? promoteOutcome.reason.code
          : null,
    }).toEqual(
      wasClaimed
        ? {
            promoteStatus: 'rejected',
            chapterCount: 0,
            resourceStatus: ResourceStatus.Pending,
            hasCleanupClaim: true,
            rejectionCode: 'UPLOAD_STATE_CONFLICT',
          }
        : {
            promoteStatus: 'fulfilled',
            chapterCount: 1,
            resourceStatus: ResourceStatus.Active,
            hasCleanupClaim: false,
            rejectionCode: null,
          },
    );
  });
});
