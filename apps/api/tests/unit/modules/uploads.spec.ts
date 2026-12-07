import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppError } from '#infra/errors/app-error.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { CosObjectStorageService } from '#infra/storage/cos-object-storage.service.ts';
import type { AnalyticsQueryService } from '#modules/analytics/analytics-query.service.ts';
import { ChaptersMapper } from '#modules/chapters/chapters.mapper.ts';
import { ChaptersService } from '#modules/chapters/chapters.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { TagsMapper } from '#modules/tags/tags.mapper.ts';
import { TagsService } from '#modules/tags/tags.service.ts';
import { UploadsMapper } from '#modules/uploads/uploads.mapper.ts';
import { UploadsService } from '#modules/uploads/uploads.service.ts';
import { WorksMapper } from '#modules/works/works.mapper.ts';
import { WorksRepository } from '#modules/works/works.repository.ts';
import { WorksService } from '#modules/works/works.service.ts';
import { AdminUploadBatchCreateBodySchema } from '@moelian/contracts/admin';
import { NOVEL_INDEX_MAX_BYTES } from '@moelian/contracts/common';
import {
  AccountStatus,
  ContentType,
  LengthType,
  PublishStatus,
  SerialStatus,
  UploadBatchStatus,
} from '@moelian/db';
import {
  createUploadStorageOrchestrator,
  UPLOAD_ORCHESTRATOR_ERROR_CODES,
  UploadOrchestratorError,
} from '@moelian/upload-engine/server';
import type { UploadStorageOrchestrator } from '@moelian/upload-engine/server';

import { createFakeOrchestrator, createFakeStorage } from '../../helpers/fake-storage.ts';
import type { FakeStorage } from '../../helpers/fake-storage.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

const createMockLogger = (): AppLoggerService =>
  ({
    info: vi.fn<(...args: Array<unknown>) => void>(),
    warn: vi.fn<(...args: Array<unknown>) => void>(),
    error: vi.fn<(...args: Array<unknown>) => void>(),
    debug: vi.fn<(...args: Array<unknown>) => void>(),
  }) as unknown as AppLoggerService;

describe('UploadsModule 契约校验与真实 PGlite 事务流转', () => {
  let testDb: PgliteTestDb;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  const createServiceWithStorage = (
    storageOverrides?: Parameters<typeof createFakeStorage>[0],
    orchestratorOverride?: UploadStorageOrchestrator,
  ) => {
    const logger = createMockLogger();
    const storage: FakeStorage = createFakeStorage(storageOverrides);
    const orchestrator =
      orchestratorOverride ??
      createUploadStorageOrchestrator(storage, {
        copyRetryMinTimeoutMs: 0,
        copyRetryMaxTimeoutMs: 0,
      });
    const resourceUrlService = new ResourceUrlService(storage);
    const resourcesService = new ResourcesService(testDb.db, storage, orchestrator, logger);
    const analyticsQueryService = {} as unknown as AnalyticsQueryService;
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
    const chaptersService = new ChaptersService(
      testDb.db,
      new ChaptersMapper(),
      storage,
      orchestrator,
      worksService,
      resourcesService,
      resourceUrlService,
      analyticsQueryService,
    );
    const service = new UploadsService(
      testDb.db,
      new UploadsMapper(),
      worksService,
      chaptersService,
      resourcesService,
      storage,
      orchestrator,
      logger,
    );
    return { service, resourcesService, storage, orchestrator, logger };
  };

  const seedAdmin = (username = 'upload_owner') =>
    testDb.db.admin.create({
      data: {
        username,
        nickname: '上传管理员',
        password: 'unused-hash-placeholder',
        status: AccountStatus.Active,
      },
    });

  const seedWork = (contentType: ContentType) =>
    testDb.db.work.create({
      data: {
        title: `上传测试-${contentType}-${Math.random()}`,
        content_type: contentType,
        author: '作者',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: PublishStatus.Draft,
      },
    });

  it('校验漫画连续页序、小说 index.json 规则与 2GB/10000 文件上限', () => {
    expect(
      AdminUploadBatchCreateBodySchema.safeParse({
        requestId: 'req-manga-ok',
        workId: 1,
        contentType: 'Manga',
        chapters: [
          {
            clientId: 'c1',
            title: '第一话',
            files: [
              { name: '000001.webp', size: 1024 },
              { name: '000002.png', size: 2048 },
            ],
          },
        ],
      }).success,
    ).toBe(true);

    expect(
      AdminUploadBatchCreateBodySchema.safeParse({
        requestId: 'req-manga-gap',
        workId: 1,
        contentType: 'Manga',
        chapters: [
          {
            clientId: 'c1',
            title: '第一话',
            files: [{ name: '000002.webp', size: 1024 }],
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      AdminUploadBatchCreateBodySchema.safeParse({
        requestId: 'req-novel-no-index',
        workId: 1,
        contentType: 'Novel',
        chapters: [
          {
            clientId: 'c1',
            title: '第一章',
            files: [{ name: 'fig1.webp', size: 1024 }],
          },
        ],
      }).success,
    ).toBe(false);

    expect(
      AdminUploadBatchCreateBodySchema.safeParse({
        requestId: 'req-novel-huge-index',
        workId: 1,
        contentType: 'Novel',
        chapters: [
          {
            clientId: 'c1',
            title: '第一章',
            files: [{ name: 'index.json', size: NOVEL_INDEX_MAX_BYTES + 1 }],
          },
        ],
      }).success,
    ).toBe(false);
  });

  it('创建 UUID 批次、单章视图、小说字数权威落库、幂等回查与取消置 Cancelled', async () => {
    const owner = await seedAdmin();
    const work = await seedWork(ContentType.Novel);
    const listDirectoryObjects =
      vi.fn<(prefix: string) => Promise<Array<{ readonly key: string; readonly size: number }>>>();
    const getPresignedUploadUrl = vi
      .fn<(key: string) => Promise<string>>()
      .mockImplementation((key) => Promise.resolve(`https://cos.example.com/${key}?sign=1`));
    const readTextObject = vi.fn<(key: string, maxBytes: number) => Promise<string | null>>();

    const { service } = createServiceWithStorage({
      listDirectoryObjects,
      getPresignedUploadUrl,
      readTextObject,
    });

    const created = await service.createUploadBatch(
      {
        requestId: 'req-novel-1',
        workId: work.id,
        contentType: ContentType.Novel,
        chapters: [
          {
            clientId: 'ch-1',
            title: '第一章',
            files: [
              { name: 'index.json', size: 120 },
              { name: 'fig1.webp', size: 500 },
            ],
          },
        ],
      },
      owner.id,
    );

    await expect(service.getUploadBatch(created.id, 999)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    const stagingPrefix = `UploadStaging/${created.id}/ch-1/`;
    listDirectoryObjects.mockResolvedValueOnce([{ key: `${stagingPrefix}index.json`, size: 120 }]);

    const view = await service.getUploadBatch(created.id, owner.id, 'ch-1');
    expect(view).toMatchObject({
      id: created.id,
      workId: work.id,
      contentType: ContentType.Novel,
      status: UploadBatchStatus.Pending,
      chapters: [
        {
          clientId: 'ch-1',
          title: '第一章',
          sortOrder: 1,
          targetChapterId: null,
          chapterId: null,
          files: [
            { name: 'index.json', size: 120, uploaded: true, url: null },
            {
              name: 'fig1.webp',
              size: 500,
              uploaded: false,
              url: `https://cos.example.com/${stagingPrefix}fig1.webp?sign=1`,
            },
          ],
        },
      ],
    });
    expect(Number.isNaN(Date.parse(view.expiresAt))).toBe(false);

    // 合法小说产物经编排器完成转正并权威计算 word_count（去除空白后 6 个字符）
    listDirectoryObjects
      .mockResolvedValueOnce([
        { key: `${stagingPrefix}index.json`, size: 120 },
        { key: `${stagingPrefix}fig1.webp`, size: 500 },
      ])
      .mockImplementationOnce(async (destinationPrefix) => [
        { key: `${destinationPrefix}index.json`, size: 120 },
        { key: `${destinationPrefix}fig1.webp`, size: 500 },
      ]);
    readTextObject.mockResolvedValue(
      JSON.stringify([
        { type: 'text', content: '正文 内容\n🌸！' },
        { type: 'img', url: 'fig1' },
      ]),
    );
    const completed = await service.completeUploadChapter(created.id, 'ch-1', owner.id);
    expect(completed).toEqual({
      chapterId: completed.chapterId,
      pageCount: null,
      wordCount: 6,
    });

    // 幂等重放返回相同 { chapterId, pageCount, wordCount }
    const replay = await service.completeUploadChapter(created.id, 'ch-1', owner.id);
    expect(replay).toEqual(completed);

    const chapter = await testDb.db.chapter.findUnique({ where: { id: completed.chapterId } });
    expect(chapter).toMatchObject({
      work_id: work.id,
      title: '第一章',
      sort_order: 1,
      status: PublishStatus.Draft,
      page_count: null,
      word_count: 6,
    });

    // 取消另一未完成批次写入 Cancelled 状态
    const created2 = await service.createUploadBatch(
      {
        requestId: 'req-novel-cancel',
        workId: work.id,
        contentType: ContentType.Novel,
        chapters: [
          {
            clientId: 'ch-2',
            title: '第二章',
            files: [{ name: 'index.json', size: 120 }],
          },
        ],
      },
      owner.id,
    );
    await expect(service.cancelUploadBatch(work.id, 'req-novel-cancel', owner.id)).resolves.toEqual(
      { cancelled: true },
    );
    expect((await testDb.db.uploadBatch.findUnique({ where: { id: created2.id } }))?.status).toBe(
      UploadBatchStatus.Cancelled,
    );
  });

  it('UploadStorageOrchestrator.promoteChapter 透传候选产物续租抛出的 UPLOAD_STATE_CONFLICT (409)，不退化为 500', async () => {
    const cosConfig = {
      cos: {
        secretId: 'id',
        secretKey: 'key',
        bucket: 'bucket-1',
        region: 'ap-guangzhou',
        url: 'https://cdn.example.com',
        domain: 'cdn.example.com',
      },
    } as unknown as AppConfigService;
    const realCos = new CosObjectStorageService(cosConfig, createMockLogger());
    const putObjectCopy = vi.fn<() => Promise<Record<string, never>>>().mockResolvedValue({});
    Reflect.set(realCos, 'client', { putObjectCopy });

    const orchestrator = createUploadStorageOrchestrator(realCos, {
      copyRetryMinTimeoutMs: 0,
      copyRetryMaxTimeoutMs: 0,
    });

    await expect(
      orchestrator.promoteChapter({
        sourcePrefix: 'UploadStaging/b1/c1/',
        destinationPrefix: 'ExtractManga/b1/c1-final/',
        files: [{ sourceName: '000001.webp', targetName: '000001.webp', expectedSize: 123 }],
        onProgress: () => {
          throw new AppError('UPLOAD_STATE_CONFLICT', '产物已被清理任务接管，请重新确认');
        },
      }),
    ).rejects.toMatchObject({
      code: 'UPLOAD_STATE_CONFLICT',
      status: 409,
    });
    expect(putObjectCopy).toHaveBeenCalledTimes(1);
  });

  it('cleanExpiredUploads 同步回收 Expired/Completed/Cancelled 三态暂存目录并隔离单批失败', async () => {
    const owner = await seedAdmin('cleanup_owner');
    const work = await seedWork(ContentType.Manga);
    const expiredAt = new Date(Date.now() - 20 * 60 * 1000);
    const failId = randomUUID();
    const okId = randomUUID();
    const cancelledId = randomUUID();

    await testDb.db.uploadBatch.create({
      data: {
        id: failId,
        request_id: 'req-fail',
        owner_id: owner.id,
        work_id: work.id,
        content_type: ContentType.Manga,
        status: UploadBatchStatus.Pending,
        expires_at: expiredAt,
        chapters: {
          create: [
            {
              client_id: 'c1',
              title: '失败章',
              sort_order: 1,
              prefix: `UploadStaging/${failId}/c1/`,
              files: [{ name: '000001.webp', size: 10 }],
            },
          ],
        },
      },
    });
    await testDb.db.uploadBatch.create({
      data: {
        id: okId,
        request_id: 'req-ok',
        owner_id: owner.id,
        work_id: work.id,
        content_type: ContentType.Manga,
        status: UploadBatchStatus.Pending,
        expires_at: expiredAt,
        chapters: {
          create: [
            {
              client_id: 'c0',
              title: '正式前缀跳过',
              sort_order: 2,
              prefix: 'ExtractManga/should-skip/',
              files: [{ name: '000001.webp', size: 10 }],
            },
            {
              client_id: 'c1',
              title: '正常清理章',
              sort_order: 3,
              prefix: `UploadStaging/${okId}/c1/`,
              files: [{ name: '000001.webp', size: 10 }],
            },
          ],
        },
      },
    });
    await testDb.db.uploadBatch.create({
      data: {
        id: cancelledId,
        request_id: 'req-cancelled',
        owner_id: owner.id,
        work_id: work.id,
        content_type: ContentType.Manga,
        status: UploadBatchStatus.Cancelled,
        expires_at: expiredAt,
        chapters: {
          create: [
            {
              client_id: 'c1',
              title: '取消章',
              sort_order: 4,
              prefix: `UploadStaging/${cancelledId}/c1/`,
              files: [{ name: '000001.webp', size: 10 }],
            },
          ],
        },
      },
    });

    const deletePrefix = vi.fn<(prefix: string) => Promise<void>>(async (prefix) => {
      if (prefix === `UploadStaging/${failId}/c1/`) {
        throw new Error('COS transient error');
      }
    });
    const fakeOrchestrator = createFakeOrchestrator({ deletePrefix });
    const { service } = createServiceWithStorage(undefined, fakeOrchestrator);
    const cleaned = await service.cleanExpiredUploads();

    expect(cleaned).toBe(2);
    expect(deletePrefix).toHaveBeenCalledTimes(3);
    expect((await testDb.db.uploadBatch.findUnique({ where: { id: failId } }))?.cleaned_at).toBe(
      null,
    );
    expect((await testDb.db.uploadBatch.findUnique({ where: { id: okId } }))?.cleaned_at).not.toBe(
      null,
    );
    expect(
      (await testDb.db.uploadBatch.findUnique({ where: { id: cancelledId } }))?.cleaned_at,
    ).not.toBeNull();
  });

  it('completeUploadChapter 精准翻译 verifyStagingObjects/PROMOTE_VERIFICATION_FAILED 为 400 UPLOAD_PRODUCT_INVALID，并原样透传 PROMOTE_COPY_FAILED', async () => {
    const owner = await seedAdmin('error_map_owner');
    const mangaWork = await seedWork(ContentType.Manga);
    const novelWork = await seedWork(ContentType.Novel);

    // 1. 暂存核验失败 -> 400 UPLOAD_PRODUCT_INVALID
    const stagingFailOrchestrator = createFakeOrchestrator({
      verifyStagingObjects: vi
        .fn<UploadStorageOrchestrator['verifyStagingObjects']>()
        .mockResolvedValue({
          ok: false,
          reason: 'missing_object',
          message: '文件缺失或大小不符，请重试上传',
          missingNames: ['000001.webp'],
        }),
    });
    const { service: stagingFailService } = createServiceWithStorage(
      undefined,
      stagingFailOrchestrator,
    );
    const batch1 = await stagingFailService.createUploadBatch(
      {
        requestId: 'req-err-staging',
        workId: mangaWork.id,
        contentType: ContentType.Manga,
        chapters: [
          {
            clientId: 'c1',
            title: '第一话',
            files: [{ name: '000001.webp', size: 120 }],
          },
        ],
      },
      owner.id,
    );
    await expect(
      stagingFailService.completeUploadChapter(batch1.id, 'c1', owner.id),
    ).rejects.toMatchObject({
      code: 'UPLOAD_PRODUCT_INVALID',
      status: 400,
    });
    expect(stagingFailOrchestrator.promoteChapter).not.toHaveBeenCalled();

    // 2. promoteChapter 抛出 PROMOTE_VERIFICATION_FAILED -> 400 UPLOAD_PRODUCT_INVALID
    const verifyErr = new UploadOrchestratorError(
      UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_VERIFICATION_FAILED,
      '正式产物核验失败，文件缺失或大小不符',
    );
    const verifyFailOrchestrator = createFakeOrchestrator({
      verifyStagingObjects: vi
        .fn<UploadStorageOrchestrator['verifyStagingObjects']>()
        .mockResolvedValue({
          ok: true,
          objects: [{ key: 'placeholder', size: 120 }],
          totalBytes: 120,
          pageCount: 1,
          wordCount: null,
        }),
      promoteChapter: vi
        .fn<UploadStorageOrchestrator['promoteChapter']>()
        .mockRejectedValue(verifyErr),
    });
    const { service: verifyFailService } = createServiceWithStorage(
      undefined,
      verifyFailOrchestrator,
    );
    const batch2 = await verifyFailService.createUploadBatch(
      {
        requestId: 'req-err-verify',
        workId: mangaWork.id,
        contentType: ContentType.Manga,
        chapters: [
          {
            clientId: 'c1',
            title: '第二话',
            files: [{ name: '000001.webp', size: 120 }],
          },
        ],
      },
      owner.id,
    );
    await expect(
      verifyFailService.completeUploadChapter(batch2.id, 'c1', owner.id),
    ).rejects.toMatchObject({
      code: 'UPLOAD_PRODUCT_INVALID',
      status: 400,
      cause: verifyErr,
    });

    // 3. promoteChapter 抛出 PROMOTE_COPY_FAILED -> 非 AppError 原样透传
    const copyErr = new UploadOrchestratorError(
      UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_COPY_FAILED,
      '正式资源复制失败，请重试确认',
    );
    const copyFailOrchestrator = createFakeOrchestrator({
      verifyStagingObjects: vi
        .fn<UploadStorageOrchestrator['verifyStagingObjects']>()
        .mockResolvedValue({
          ok: true,
          objects: [{ key: 'placeholder', size: 120 }],
          totalBytes: 120,
          pageCount: 1,
          wordCount: null,
        }),
      promoteChapter: vi
        .fn<UploadStorageOrchestrator['promoteChapter']>()
        .mockRejectedValue(copyErr),
    });
    const { service: copyFailService } = createServiceWithStorage(undefined, copyFailOrchestrator);
    const batch3 = await copyFailService.createUploadBatch(
      {
        requestId: 'req-err-copy',
        workId: mangaWork.id,
        contentType: ContentType.Manga,
        chapters: [
          {
            clientId: 'c1',
            title: '第三话',
            files: [{ name: '000001.webp', size: 120 }],
          },
        ],
      },
      owner.id,
    );
    await expect(copyFailService.completeUploadChapter(batch3.id, 'c1', owner.id)).rejects.toBe(
      copyErr,
    );

    // 4. 小说转正后二次核验失败 -> 400 UPLOAD_PRODUCT_INVALID
    const novelFinalFailOrchestrator = createFakeOrchestrator({
      verifyStagingObjects: vi
        .fn<UploadStorageOrchestrator['verifyStagingObjects']>()
        .mockResolvedValueOnce({
          ok: true,
          objects: [{ key: 'placeholder', size: 120 }],
          totalBytes: 120,
          pageCount: null,
          wordCount: 5,
        })
        .mockResolvedValueOnce({
          ok: false,
          reason: 'invalid_novel_index_schema',
          message: '小说索引格式错误',
        }),
      promoteChapter: vi.fn<UploadStorageOrchestrator['promoteChapter']>().mockResolvedValue({
        objects: [{ key: 'final', size: 120 }],
        totalBytes: 120,
      }),
    });
    const { service: novelFinalFailService } = createServiceWithStorage(
      undefined,
      novelFinalFailOrchestrator,
    );
    const batch4 = await novelFinalFailService.createUploadBatch(
      {
        requestId: 'req-err-novel-final',
        workId: novelWork.id,
        contentType: ContentType.Novel,
        chapters: [
          {
            clientId: 'c1',
            title: '第一章',
            files: [{ name: 'index.json', size: 120 }],
          },
        ],
      },
      owner.id,
    );
    await expect(
      novelFinalFailService.completeUploadChapter(batch4.id, 'c1', owner.id),
    ).rejects.toMatchObject({
      code: 'UPLOAD_PRODUCT_INVALID',
      status: 400,
      message: '小说索引格式错误',
    });
  });
});
