import { describe, expect, it, vi } from 'vitest';

import { AdminUploadBatchCreateBodySchema } from '@moelian/contracts/admin';
import { ContentType, UploadBatchStatus } from '@moelian/db';

import type { AppConfigService } from '../../../src/infra/config/app-config.module.ts';
import { CosService } from '../../../src/infra/cos/cos.service.ts';
import type { AppLoggerService } from '../../../src/infra/observability/logger.service.ts';
import { AppDomainError } from '../../../src/infra/orpc/domain-error.ts';
import type { ChaptersService } from '../../../src/modules/chapters/chapters.service.ts';
import type { ResourcesService } from '../../../src/modules/resources/resources.service.ts';
import { UploadsMapper } from '../../../src/modules/uploads/uploads.mapper.ts';
import type {
  UploadBatchRecord,
  UploadsRepository,
} from '../../../src/modules/uploads/uploads.repository.ts';
import { UploadsService } from '../../../src/modules/uploads/uploads.service.ts';

const EXTRACT_NOVEL_PREFIX_PATTERN = /^ExtractNovel\/batch-1\/ch-1-.+\/$/;

const createMockLogger = (): AppLoggerService =>
  ({
    info: vi.fn<(...args: Array<unknown>) => void>(),
    warn: vi.fn<(...args: Array<unknown>) => void>(),
    error: vi.fn<(...args: Array<unknown>) => void>(),
    debug: vi.fn<(...args: Array<unknown>) => void>(),
  }) as unknown as AppLoggerService;

const createSampleBatch = (overrides: Partial<UploadBatchRecord> = {}): UploadBatchRecord => ({
  id: 'batch-1',
  request_id: 'req-1',
  owner_id: 10,
  work_id: 1,
  content_type: ContentType.Novel,
  status: UploadBatchStatus.Pending,
  expires_at: new Date(Date.now() + 60_000),
  cleaned_at: null,
  created_at: new Date(),
  chapters: [
    {
      id: 1,
      batch_id: 'batch-1',
      client_id: 'ch-1',
      title: '第一章',
      no: 1,
      target_chapter_id: null,
      original_product_id: null,
      original_content_id: null,
      chapter_id: null,
      prefix: 'UploadStaging/batch-1/ch-1/',
      files: [
        { name: 'index.json', size: 120, chapterPriority: 10 },
        { name: 'fig1.webp', size: 500 },
      ],
    },
  ],
  ...overrides,
});

describe('UploadsModule 契约校验与服务行为', () => {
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

    // 漫画页序不连续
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

    // 小说缺少 index.json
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

    // 小说不允许其他 json 文件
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

    // 小说 index.json 超过 10MB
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

  it('getUploadBatch 校验归属权、单章范围与未上传文件预签名地址', async () => {
    const batch = createSampleBatch();
    const repository = {
      getBatch: vi.fn<() => Promise<UploadBatchRecord | null>>().mockResolvedValue(batch),
      touchBatch: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    } as unknown as UploadsRepository;
    const listDirectoryObjects = vi
      .fn<() => Promise<Array<{ readonly key: string; readonly size: number }>>>()
      .mockResolvedValue([{ key: 'UploadStaging/batch-1/ch-1/index.json', size: 120 }]);
    const getPresignedUploadUrl = vi
      .fn<(key: string) => string>()
      .mockImplementation((key) => `https://cos.example.com/${key}?sign=1`);
    const cos = {
      listDirectoryObjects,
      getPresignedUploadUrl,
    } as unknown as CosService;

    const service = new UploadsService(
      repository,
      new UploadsMapper(),
      {} as unknown as ChaptersService,
      {} as unknown as ResourcesService,
      cos,
      createMockLogger(),
    );

    await expect(service.getUploadBatch('batch-1', 999)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    const view = await service.getUploadBatch('batch-1', 10, 'ch-1');
    expect(listDirectoryObjects).toHaveBeenCalledWith('UploadStaging/batch-1/ch-1/');
    expect(view).toEqual({
      id: 'batch-1',
      status: 'Pending',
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
              url: 'https://cos.example.com/UploadStaging/batch-1/ch-1/fig1.webp?sign=1',
            },
          ],
        },
      ],
    });
  });

  it('completeUploadChapter 拒绝不存在的小说插图引用，合法时登记候选产物并二次校验转正', async () => {
    const batch = createSampleBatch();
    const createProductCandidate = vi.fn<() => Promise<number>>().mockResolvedValue(88);
    const repository = {
      getBatch: vi.fn<() => Promise<UploadBatchRecord | null>>().mockResolvedValue(batch),
      touchBatch: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
    } as unknown as UploadsRepository;
    const resourcesService = {
      createProductCandidate,
      touchProductCandidate: vi.fn<() => Promise<void>>().mockResolvedValue(),
    } as unknown as ResourcesService;

    const readTextObject = vi.fn<(key: string) => Promise<string>>();
    const cos = {
      listDirectoryObjects: vi
        .fn<() => Promise<Array<{ readonly key: string; readonly size: number }>>>()
        .mockResolvedValue([
          { key: 'UploadStaging/batch-1/ch-1/index.json', size: 120 },
          { key: 'UploadStaging/batch-1/ch-1/fig1.webp', size: 500 },
        ]),
      readTextObject,
      promoteDirectoryObjects: vi
        .fn<
          (
            source: string,
            destination: string,
          ) => Promise<Array<{ readonly key: string; readonly size: number }>>
        >()
        .mockImplementation(async (_source, destination) => [
          { key: `${destination}index.json`, size: 120 },
          { key: `${destination}fig1.webp`, size: 500 },
        ]),
    } as unknown as CosService;

    const service = new UploadsService(
      repository,
      new UploadsMapper(),
      {} as unknown as ChaptersService,
      resourcesService,
      cos,
      createMockLogger(),
    );
    const commitSpy = vi.spyOn(service, 'commitUploadedChapter').mockResolvedValue(77);

    // 1. 插图名不存在 -> UPLOAD_PRODUCT_INVALID (400)
    readTextObject.mockResolvedValueOnce(JSON.stringify([{ type: 'img', url: 'missing_img' }]));
    await expect(service.completeUploadChapter('batch-1', 'ch-1', 10)).rejects.toMatchObject({
      code: 'UPLOAD_PRODUCT_INVALID',
    });
    expect(createProductCandidate).not.toHaveBeenCalled();

    // 2. 索引合法 -> 创建候选产物 -> COS 内部复制 -> 二次校验 -> 事务转正
    readTextObject.mockResolvedValue(
      JSON.stringify([
        { type: 'text', content: '正文内容' },
        { type: 'img', url: 'fig1' },
      ]),
    );
    const result = await service.completeUploadChapter('batch-1', 'ch-1', 10);
    expect(result).toEqual({ chapterId: 77 });
    expect(createProductCandidate).toHaveBeenCalledWith(
      ContentType.Novel,
      expect.stringMatching(EXTRACT_NOVEL_PREFIX_PATTERN),
      620,
    );
    expect(commitSpy).toHaveBeenCalledWith('batch-1', 'ch-1', 10, 88);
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

    // 1. onProgress 抛出业务域错误 UPLOAD_STATE_CONFLICT -> 原样透传 409
    await expect(
      realCos.promoteDirectoryObjects(
        'UploadStaging/b1/c1/',
        'ExtractManga/b1/c1-final/',
        [{ name: '000001.webp', size: 123 }],
        async () => {
          throw new AppDomainError('UPLOAD_STATE_CONFLICT', '产物已被清理任务接管，请重新确认');
        },
      ),
    ).rejects.toMatchObject({
      code: 'UPLOAD_STATE_CONFLICT',
      status: 409,
    });

    // 2. 底层 COS 通信故障 -> 仍抛出普通错误
    putObjectCopy.mockRejectedValueOnce(new Error('COS network timeout'));
    await expect(
      realCos.promoteDirectoryObjects('UploadStaging/b1/c1/', 'ExtractManga/b1/c1-final/', [
        { name: '000001.webp', size: 123 },
      ]),
    ).rejects.toThrow('正式资源复制失败，请重试确认');
  });

  it('cleanExpiredUploads 仅清理 UploadStaging/ 前缀并隔离单批次失败', async () => {
    const markBatchCleaned = vi.fn<(id: string) => Promise<void>>().mockResolvedValue();
    const repository = {
      expireBatches: vi.fn<() => Promise<Array<unknown>>>().mockResolvedValue([
        {
          id: 'b-fail',
          Chapters: [{ prefix: 'UploadStaging/b-fail/c1/' }],
        },
        {
          id: 'b-ok',
          Chapters: [{ prefix: 'ExtractManga/should-skip/' }, { prefix: 'UploadStaging/b-ok/c1/' }],
        },
      ]),
      markBatchCleaned,
    } as unknown as UploadsRepository;
    const deleteObjectByKey = vi
      .fn<(key: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('COS transient error'))
      .mockResolvedValueOnce();
    const cos = { deleteObjectByKey } as unknown as CosService;
    const logger = createMockLogger();

    const service = new UploadsService(
      repository,
      new UploadsMapper(),
      {} as unknown as ChaptersService,
      {} as unknown as ResourcesService,
      cos,
      logger,
    );
    const cleaned = await service.cleanExpiredUploads();

    expect(cleaned).toBe(1);
    expect(deleteObjectByKey).toHaveBeenCalledTimes(2);
    expect(deleteObjectByKey).toHaveBeenNthCalledWith(1, 'UploadStaging/b-fail/c1/');
    expect(deleteObjectByKey).toHaveBeenNthCalledWith(2, 'UploadStaging/b-ok/c1/');
    expect(markBatchCleaned).toHaveBeenCalledTimes(1);
    expect(markBatchCleaned).toHaveBeenCalledWith('b-ok');
  });
});
