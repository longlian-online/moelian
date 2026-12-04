import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AdminUploadBatchCreateBodySchema, NOVEL_INDEX_MAX_BYTES } from '@moelian/contracts/admin';
import {
  ContentType,
  LengthType,
  Role,
  SerialStatus,
  Status,
  UploadBatchStatus,
} from '@moelian/db';

import type { AppConfigService } from '../../../src/infra/config/app-config.service.ts';
import { CosService } from '../../../src/infra/cos/cos.service.ts';
import { AppError } from '../../../src/infra/errors/app-error.ts';
import type { AppLoggerService } from '../../../src/infra/observability/logger.service.ts';
import type { AnalyticsQueryService } from '../../../src/modules/analytics/analytics-query.service.ts';
import { ChaptersMapper } from '../../../src/modules/chapters/chapters.mapper.ts';
import { ChaptersService } from '../../../src/modules/chapters/chapters.service.ts';
import { ResourceUrlService } from '../../../src/modules/resources/resource-url.service.ts';
import { ResourcesService } from '../../../src/modules/resources/resources.service.ts';
import { UploadsMapper } from '../../../src/modules/uploads/uploads.mapper.ts';
import { UploadsService } from '../../../src/modules/uploads/uploads.service.ts';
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

  const createServiceWithCos = (cos: Partial<CosService>) => {
    const logger = createMockLogger();
    const cosInstance = cos as unknown as CosService;
    const resourcesService = new ResourcesService(testDb.db, cosInstance, logger);
    const chaptersService = new ChaptersService(
      testDb.db,
      new ChaptersMapper(),
      cosInstance,
      resourcesService,
      new ResourceUrlService(cosInstance),
      {} as unknown as AnalyticsQueryService,
    );
    const service = new UploadsService(
      testDb.db,
      new UploadsMapper(),
      chaptersService,
      resourcesService,
      cosInstance,
      logger,
    );
    return { service, resourcesService, logger };
  };

  const seedWork = (contentType: ContentType) =>
    testDb.db.work.create({
      data: {
        biz_no: `biz-upload-${Math.random()}`,
        title: `上传测试-${contentType}`,
        content_type: contentType,
        author: '作者',
        description: '简介',
        length_type: LengthType.Short,
        serial_status: SerialStatus.Serializing,
        status: Status.Enable,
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
        requestId: 'req-novel-extra-json',
        workId: 1,
        contentType: 'Novel',
        chapters: [
          {
            clientId: 'c1',
            title: '第一章',
            files: [
              { name: 'index.json', size: 100 },
              { name: 'meta.json', size: 50 },
            ],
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
            files: [{ name: 'index.json', size: 10 * 1024 * 1024 + 1 }],
          },
        ],
      }).success,
    ).toBe(false);
  });

  it('创建批次、归属校验、单章视图预签名、小说索引校验与真实事务转正全链路', async () => {
    const owner = await testDb.db.user.create({
      data: {
        username: 'upload_owner',
        nickname: '上传超管',
        password: 'unused-hash-placeholder',
        role: Role.SuperAdmin,
        status: Status.Enable,
      },
    });
    const work = await seedWork(ContentType.Novel);
    const listDirectoryObjects =
      vi.fn<(prefix: string) => Promise<Array<{ readonly key: string; readonly size: number }>>>();
    const getPresignedUploadUrl = vi
      .fn<(key: string) => string>()
      .mockImplementation((key) => `https://cos.example.com/${key}?sign=1`);
    const readTextObject = vi.fn<(key: string, maxBytes: number) => Promise<string>>();
    const promoteDirectoryObjects = vi
      .fn<
        (
          source: string,
          destination: string,
        ) => Promise<Array<{ readonly key: string; readonly size: number }>>
      >()
      .mockImplementation(async (_source, destination) => [
        { key: `${destination}index.json`, size: 120 },
        { key: `${destination}fig1.webp`, size: 500 },
      ]);

    const { service } = createServiceWithCos({
      listDirectoryObjects,
      getPresignedUploadUrl,
      readTextObject,
      promoteDirectoryObjects,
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
    expect(listDirectoryObjects).toHaveBeenCalledWith(stagingPrefix);
    expect(view).toEqual({
      id: created.id,
      status: UploadBatchStatus.Pending,
      chapters: [
        {
          clientId: 'ch-1',
          title: '第一章',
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

    // 非法插图引用应在登记候选产物前被拒
    listDirectoryObjects.mockResolvedValueOnce([
      { key: `${stagingPrefix}index.json`, size: 120 },
      { key: `${stagingPrefix}fig1.webp`, size: 500 },
    ]);
    readTextObject.mockResolvedValueOnce(JSON.stringify([{ type: 'img', url: 'missing_img' }]));
    await expect(service.completeUploadChapter(created.id, 'ch-1', owner.id)).rejects.toMatchObject(
      {
        code: 'UPLOAD_PRODUCT_INVALID',
      },
    );
    expect(await testDb.db.resource.count()).toBe(0);

    // 合法小说产物完成转正并自动完结批次
    listDirectoryObjects.mockResolvedValueOnce([
      { key: `${stagingPrefix}index.json`, size: 120 },
      { key: `${stagingPrefix}fig1.webp`, size: 500 },
    ]);
    readTextObject.mockResolvedValue(
      JSON.stringify([
        { type: 'text', content: '正文内容' },
        { type: 'img', url: 'fig1' },
      ]),
    );
    const completed = await service.completeUploadChapter(created.id, 'ch-1', owner.id);
    expect(readTextObject).toHaveBeenCalledWith(
      `${stagingPrefix}index.json`,
      NOVEL_INDEX_MAX_BYTES,
    );

    const chapter = await testDb.db.chapter.findUnique({ where: { id: completed.chapterId } });
    expect(chapter).toMatchObject({
      work_id: work.id,
      title: '第一章',
      content_type: ContentType.Novel,
      status: Status.Disable,
      total_page: null,
    });
    const batch = await testDb.db.uploadBatch.findUnique({ where: { id: created.id } });
    expect(batch?.status).toBe(UploadBatchStatus.Completed);
  });

  it('CosService.promoteDirectoryObjects 透传候选产物续租抛出的 UPLOAD_STATE_CONFLICT (409)，不退化为 500', async () => {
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
    const realCos = new CosService(cosConfig, createMockLogger());
    const putObjectCopy = vi.fn<() => Promise<Record<string, never>>>().mockResolvedValue({});
    Reflect.set(realCos, 'client', { putObjectCopy });

    await expect(
      realCos.promoteDirectoryObjects(
        'UploadStaging/b1/c1/',
        'ExtractManga/b1/c1-final/',
        [{ name: '000001.webp', size: 123 }],
        async () => {
          throw new AppError('UPLOAD_STATE_CONFLICT', '产物已被清理任务接管，请重新确认');
        },
      ),
    ).rejects.toMatchObject({
      code: 'UPLOAD_STATE_CONFLICT',
      status: 409,
    });

    putObjectCopy.mockRejectedValueOnce(new Error('COS network timeout'));
    await expect(
      realCos.promoteDirectoryObjects('UploadStaging/b1/c1/', 'ExtractManga/b1/c1-final/', [
        { name: '000001.webp', size: 123 },
      ]),
    ).rejects.toThrow('正式资源复制失败，请重试确认');
  });

  it('cleanExpiredUploads 仅清理已过缓冲期的 UploadStaging/ 前缀并隔离单批次失败', async () => {
    const work = await seedWork(ContentType.Manga);
    const expiredAt = new Date(Date.now() - 20 * 60 * 1000);

    await testDb.db.uploadBatch.create({
      data: {
        id: 'b-fail',
        request_id: 'req-fail',
        owner_id: 1,
        work_id: work.id,
        content_type: ContentType.Manga,
        status: UploadBatchStatus.Pending,
        expires_at: expiredAt,
        Chapters: {
          create: [
            {
              client_id: 'c1',
              title: '失败章',
              no: 1,
              prefix: 'UploadStaging/b-fail/c1/',
              files: [{ name: '000001.webp', size: 10 }],
            },
          ],
        },
      },
    });
    await testDb.db.uploadBatch.create({
      data: {
        id: 'b-ok',
        request_id: 'req-ok',
        owner_id: 1,
        work_id: work.id,
        content_type: ContentType.Manga,
        status: UploadBatchStatus.Pending,
        expires_at: expiredAt,
        Chapters: {
          create: [
            {
              client_id: 'c0',
              title: '正式前缀跳过',
              no: 2,
              prefix: 'ExtractManga/should-skip/',
              files: [{ name: '000001.webp', size: 10 }],
            },
            {
              client_id: 'c1',
              title: '正常清理章',
              no: 3,
              prefix: 'UploadStaging/b-ok/c1/',
              files: [{ name: '000001.webp', size: 10 }],
            },
          ],
        },
      },
    });

    const deleteDirectory = vi.fn<(prefix: string) => Promise<void>>(async (prefix) => {
      if (prefix === 'UploadStaging/b-fail/c1/') {
        throw new Error('COS transient error');
      }
    });
    const { service } = createServiceWithCos({ deleteDirectory });
    const cleaned = await service.cleanExpiredUploads();

    expect(cleaned).toBe(1);
    expect(deleteDirectory).toHaveBeenCalledTimes(2);
    expect(deleteDirectory).toHaveBeenCalledWith('UploadStaging/b-fail/c1/');
    expect(deleteDirectory).toHaveBeenCalledWith('UploadStaging/b-ok/c1/');

    const batchFail = await testDb.db.uploadBatch.findUnique({ where: { id: 'b-fail' } });
    const batchOk = await testDb.db.uploadBatch.findUnique({ where: { id: 'b-ok' } });
    expect(batchFail?.status).toBe(UploadBatchStatus.Expired);
    expect(batchFail?.cleaned_at).toBeNull();
    expect(batchOk?.status).toBe(UploadBatchStatus.Expired);
    expect(batchOk?.cleaned_at).not.toBeNull();
  });
});
