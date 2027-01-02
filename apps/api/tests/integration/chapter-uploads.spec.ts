import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { AnalyticsMapper } from '#modules/analytics/analytics.mapper.ts';
import { AnalyticsRepository } from '#modules/analytics/analytics.repository.ts';
import { ChapterUploadService } from '#modules/chapters/chapter-upload.service.ts';
import { ChaptersMapper } from '#modules/chapters/chapters.mapper.ts';
import { ChaptersService } from '#modules/chapters/chapters.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { WorksMapper } from '#modules/works/works.mapper.ts';
import { WorksRepository } from '#modules/works/works.repository.ts';
import { WorksService } from '#modules/works/works.service.ts';
import {
  AccountStatus,
  ContentType,
  LengthType,
  ResourceStatus,
  ResourceType,
} from '@moelian/contracts/common';
import type { DbClient } from '@moelian/db';
import { createPrismaClient } from '@moelian/db';
import { createUploadStorageOrchestrator } from '@moelian/upload-engine/server';

import { createInMemoryFakeStorage } from '../helpers/fake-storage.ts';
import { assertIsolatedTestDb, resetApiTestDatabase } from '../helpers/test-db.ts';

const TEST_DB_URL = process.env.API_TEST_DATABASE_URL?.trim();
const SAMPLE_IMAGE_BYTES = new Uint8Array(123).fill(7);
const EXPIRED_RESOURCE_CUTOFF_MS = 30 * 60 * 1000;
const SINGLE_MANGA_FILES = [
  { storageName: '000001.webp', size: SAMPLE_IMAGE_BYTES.byteLength },
] as const;

describe.runIf(Boolean(TEST_DB_URL))(
  'PostgreSQL 18 集成测试：ChapterUpload 并发锁、标题互斥、替换乐观锁与 GC 抢占',
  () => {
    let db: DbClient;
    let chapterUploadService: ChapterUploadService;
    let resourcesService: ResourcesService;
    let objects: Map<string, Uint8Array>;
    let workId: number;
    let uploaderId: number;

    beforeAll(async () => {
      const dbUrl = TEST_DB_URL ?? '';
      assertIsolatedTestDb(dbUrl);
      db = createPrismaClient({ connectionString: dbUrl });
      await db.connect();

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
      resourcesService = new ResourcesService(
        db,
        storage,
        orchestrator,
        logger,
        resourceUrlService,
      );
      const analyticsQueryService = new AnalyticsQueryService(
        db,
        new AnalyticsRepository(db),
        new AnalyticsMapper(resourceUrlService),
      );
      const worksService = new WorksService(
        db,
        new WorksRepository(db),
        new WorksMapper(resourceUrlService),
        resourcesService,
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
      chapterUploadService = new ChapterUploadService(
        db,
        worksService,
        chaptersService,
        resourcesService,
        storage,
        orchestrator,
      );
    });

    afterAll(async () => {
      await db.close();
    });

    beforeEach(async () => {
      vi.restoreAllMocks();
      objects.clear();
      await resetApiTestDatabase(db);

      const uploader = await db.orm.public.Admin.create({
        username: 'upload_int_admin',
        nickname: '直传集成站务',
        password: 'unused-hash-placeholder',
        status: AccountStatus.Active,
      });
      uploaderId = uploader.id;

      const work = await db.orm.public.Work.create({
        title: '直传并发测试作品',
        author: '测试作者',
        description: '测试简介',
        content_type: ContentType.Manga,
        length_type: LengthType.Short,
      });
      workId = work.id;
    });

    const prepareDirectUpload = async (options: {
      title?: string;
      targetChapterId?: number;
      files?: Array<{ storageName: string; size: number }>;
    }) => {
      const files = options.files ?? [...SINGLE_MANGA_FILES];
      const initialized = await chapterUploadService.initUpload(workId, {
        title: options.title,
        targetChapterId: options.targetChapterId,
        files,
      });
      const resource = await db.orm.public.Resource.where({ id: initialized.resourceId }).first();
      expect(resource).not.toBeNull();
      for (const file of files) {
        objects.set(`${resource?.key ?? ''}${file.storageName}`, new Uint8Array(file.size).fill(7));
      }
      return initialized;
    };

    it('两个独立章节并发 commitUpload 至同一 Work 无死锁并分配不冲突的 sort_order [1, 2]', async () => {
      const [initA, initB] = await Promise.all([
        prepareDirectUpload({ title: '并发第一话' }),
        prepareDirectUpload({ title: '并发第二话' }),
      ]);

      const [committedA, committedB] = await Promise.all([
        chapterUploadService.commitUpload(
          workId,
          initA.resourceId,
          {
            title: '并发第一话',
            files: [...SINGLE_MANGA_FILES],
            autoPublish: false,
            publishWork: false,
          },
          uploaderId,
        ),
        chapterUploadService.commitUpload(
          workId,
          initB.resourceId,
          {
            title: '并发第二话',
            files: [...SINGLE_MANGA_FILES],
            autoPublish: false,
            publishWork: false,
          },
          uploaderId,
        ),
      ]);

      expect(committedA.chapterId).not.toBe(committedB.chapterId);
      const chapters = await db.orm.public.Chapter.where({ work_id: workId, deleted_at: null })
        .orderBy((chapter) => chapter.sort_order.asc())
        .all();
      expect(chapters.map((chapter) => chapter.sort_order)).toEqual([1, 2]);
      expect(
        (
          await db.orm.public.Resource.where({ status: ResourceStatus.Active }).aggregate((a) => ({
            count: a.count(),
          }))
        ).count,
      ).toBe(2);
    });

    it('同作品并发 commitUpload 同名标题严格 1 成功 + 1 失败 409 CHAPTER_TITLE_CONFLICT', async () => {
      const [initA, initB] = await Promise.all([
        prepareDirectUpload({ title: '重复话名' }),
        prepareDirectUpload({ title: '重复话名' }),
      ]);

      const results = await Promise.allSettled([
        chapterUploadService.commitUpload(
          workId,
          initA.resourceId,
          {
            title: '重复话名',
            files: [...SINGLE_MANGA_FILES],
            autoPublish: false,
            publishWork: false,
          },
          uploaderId,
        ),
        chapterUploadService.commitUpload(
          workId,
          initB.resourceId,
          {
            title: '重复话名',
            files: [...SINGLE_MANGA_FILES],
            autoPublish: false,
            publishWork: false,
          },
          uploaderId,
        ),
      ]);

      const fulfilled = results.filter((item) => item.status === 'fulfilled');
      const rejected = results.filter((item) => item.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0]?.reason).toMatchObject({ code: 'CHAPTER_TITLE_CONFLICT', status: 409 });
      expect(
        (
          await db.orm.public.Chapter.where({ work_id: workId, deleted_at: null }).aggregate(
            (a) => ({ count: a.count() }),
          )
        ).count,
      ).toBe(1);
      expect(
        (
          await db.orm.public.Resource.where({ status: ResourceStatus.Active }).aggregate((a) => ({
            count: a.count(),
          }))
        ).count,
      ).toBe(1);
      expect(
        (
          await db.orm.public.Resource.where({ status: ResourceStatus.Pending }).aggregate((a) => ({
            count: a.count(),
          }))
        ).count,
      ).toBe(1);
    });

    it('对同一 resourceId 并发 commitUpload 两次只创建 1 个 Chapter 与 1 条 Active Resource', async () => {
      const init = await prepareDirectUpload({ title: '单话直传' });

      const results = await Promise.allSettled([
        chapterUploadService.commitUpload(
          workId,
          init.resourceId,
          {
            title: '单话直传',
            files: [...SINGLE_MANGA_FILES],
            autoPublish: false,
            publishWork: false,
          },
          uploaderId,
        ),
        chapterUploadService.commitUpload(
          workId,
          init.resourceId,
          {
            title: '单话直传',
            files: [...SINGLE_MANGA_FILES],
            autoPublish: false,
            publishWork: false,
          },
          uploaderId,
        ),
      ]);

      const fulfilled = results.filter((item) => item.status === 'fulfilled');
      const rejected = results.filter((item) => item.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0]?.reason).toMatchObject({ code: 'UPLOAD_STATE_CONFLICT', status: 409 });
      expect(
        (
          await db.orm.public.Chapter.where({ work_id: workId, deleted_at: null }).aggregate(
            (a) => ({ count: a.count() }),
          )
        ).count,
      ).toBe(1);
      expect(
        (
          await db.orm.public.Resource.where({ status: ResourceStatus.Active }).aggregate((a) => ({
            count: a.count(),
          }))
        ).count,
      ).toBe(1);
      expect(
        (
          await db.orm.public.Resource.where({ status: ResourceStatus.Pending }).aggregate((a) => ({
            count: a.count(),
          }))
        ).count,
      ).toBe(0);
    });

    it('单章替换检测 originalProductId 并发变更拦截 409，合法替换保留最新标题并释放旧 Resource', async () => {
      const initial = await prepareDirectUpload({ title: '原标题' });
      const { chapterId } = await chapterUploadService.commitUpload(
        workId,
        initial.resourceId,
        {
          title: '原标题',
          files: [...SINGLE_MANGA_FILES],
          autoPublish: false,
          publishWork: false,
        },
        uploaderId,
      );

      const staleReplace = await prepareDirectUpload({ targetChapterId: chapterId });
      expect(staleReplace.originalProductId).toBe(initial.resourceId);

      const concurrentResource = await db.orm.public.Resource.create({
        type: ResourceType.ExtractManga,
        key: `ExtractManga/work-${workId}/newer/`,
        size: 1n,
        status: ResourceStatus.Active,
      });
      await db.orm.public.Chapter.where({ id: chapterId }).updateFirst({
        product_id: concurrentResource.id,
      });

      await expect(
        chapterUploadService.commitUpload(
          workId,
          staleReplace.resourceId,
          {
            targetChapterId: chapterId,
            originalProductId: staleReplace.originalProductId,
            files: [...SINGLE_MANGA_FILES],
            autoPublish: false,
            publishWork: false,
          },
          uploaderId,
        ),
      ).rejects.toMatchObject({ code: 'UPLOAD_STATE_CONFLICT', status: 409 });

      const validReplace = await prepareDirectUpload({ targetChapterId: chapterId });
      expect(validReplace.originalProductId).toBe(concurrentResource.id);
      await db.orm.public.Chapter.where({ id: chapterId }).updateFirst({
        title: '更新后的元信息标题',
      });

      await chapterUploadService.commitUpload(
        workId,
        validReplace.resourceId,
        {
          targetChapterId: chapterId,
          originalProductId: validReplace.originalProductId,
          files: [...SINGLE_MANGA_FILES],
          autoPublish: false,
          publishWork: false,
        },
        uploaderId,
      );

      const updatedChapter = await db.orm.public.Chapter.where({ id: chapterId }).first();
      expect(updatedChapter?.title).toBe('更新后的元信息标题');
      expect(updatedChapter?.product_id).toBe(validReplace.resourceId);
      expect(
        (await db.orm.public.Resource.where({ id: concurrentResource.id }).first())?.status,
      ).toBe(ResourceStatus.Pending);
    });

    it('ResourcesService.claimExpired 与 ChapterUploadService.commitUpload 并发争抢同一 Pending Resource 严格原子互斥', async () => {
      const init = await prepareDirectUpload({ title: '候选争抢话' });
      const cutoff = new Date(Date.now() - EXPIRED_RESOURCE_CUTOFF_MS);

      await db.orm.public.Resource.where({ id: init.resourceId }).updateFirst({
        updated_at: new Date(0),
      });

      const [claimResult, commitResult] = await Promise.all([
        resourcesService.claimExpired(init.resourceId, cutoff, new Date()),
        chapterUploadService
          .commitUpload(
            workId,
            init.resourceId,
            {
              title: '候选争抢话',
              files: [...SINGLE_MANGA_FILES],
              autoPublish: false,
              publishWork: false,
            },
            uploaderId,
          )
          .then(
            (value) => ({ status: 'fulfilled' as const, value }),
            (reason: unknown) => ({ status: 'rejected' as const, reason }),
          ),
      ]);

      const { count: chapterCount } = await db.orm.public.Chapter.where({
        work_id: workId,
        deleted_at: null,
      }).aggregate((a) => ({ count: a.count() }));
      const candidateResource = await db.orm.public.Resource.where({ id: init.resourceId }).first();

      expect({
        commitStatus: commitResult.status,
        chapterCount,
        resourceStatus: candidateResource?.status,
        hasCleanupClaim: candidateResource?.cleanup_claimed_at !== null,
        rejectionCode:
          commitResult.status === 'rejected' &&
          typeof commitResult.reason === 'object' &&
          commitResult.reason !== null &&
          'code' in commitResult.reason
            ? commitResult.reason.code
            : null,
      }).toEqual(
        claimResult
          ? {
              commitStatus: 'rejected',
              chapterCount: 0,
              resourceStatus: ResourceStatus.Pending,
              hasCleanupClaim: true,
              rejectionCode: 'UPLOAD_STATE_CONFLICT',
            }
          : {
              commitStatus: 'fulfilled',
              chapterCount: 1,
              resourceStatus: ResourceStatus.Active,
              hasCleanupClaim: false,
              rejectionCode: null,
            },
      );
    });

    it('两个并发 updateMangaPages 编辑同一章节严格 1 成功 + 1 失败 409 UPLOAD_STATE_CONFLICT', async () => {
      const init = await prepareDirectUpload({
        title: '并发理图话',
        files: [
          { storageName: '000001.webp', size: SAMPLE_IMAGE_BYTES.byteLength },
          { storageName: '000002.webp', size: SAMPLE_IMAGE_BYTES.byteLength },
        ],
      });
      const committed = await chapterUploadService.commitUpload(
        workId,
        init.resourceId,
        {
          title: '并发理图话',
          files: [
            { storageName: '000001.webp', size: SAMPLE_IMAGE_BYTES.byteLength },
            { storageName: '000002.webp', size: SAMPLE_IMAGE_BYTES.byteLength },
          ],
          autoPublish: false,
          publishWork: false,
        },
        uploaderId,
      );

      const results = await Promise.allSettled([
        chapterUploadService.updateMangaPages(
          committed.chapterId,
          {
            originalProductId: init.resourceId,
            pages: [
              { source: 'existing', storageName: '000002.webp' },
              { source: 'existing', storageName: '000001.webp' },
            ],
          },
          uploaderId,
        ),
        chapterUploadService.updateMangaPages(
          committed.chapterId,
          {
            originalProductId: init.resourceId,
            pages: [{ source: 'existing', storageName: '000001.webp' }],
          },
          uploaderId,
        ),
      ]);

      const fulfilled = results.filter((item) => item.status === 'fulfilled');
      const rejected = results.filter((item) => item.status === 'rejected');
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0]?.reason).toMatchObject({ code: 'UPLOAD_STATE_CONFLICT', status: 409 });
      expect(
        (
          await db.orm.public.Resource.where({ status: ResourceStatus.Active }).aggregate((a) => ({
            count: a.count(),
          }))
        ).count,
      ).toBe(1);
    });
  },
);
