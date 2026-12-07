import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { AdminResourceUploadType } from '@moelian/contracts/common';
import { ContentType, ResourceStatus, ResourceType } from '@moelian/db';

import { createFakeOrchestrator, createFakeStorage } from '../../helpers/fake-storage.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

const COVER_WEBP_KEY_PATTERN = /^Cover\/.+\.webp$/;

describe('ResourceUrlService & ResourcesService', () => {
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

  it('ResourceUrlService 返回可空公开 URL，并过滤 0 字节对象解析目录 URL 列表与 stem 映射', async () => {
    const storage = createFakeStorage();
    storage.listDirectoryObjects
      .mockResolvedValueOnce([
        { key: 'ExtractManga/w1/c1/000001.webp', size: 512 },
        { key: 'ExtractManga/w1/c1/empty.webp', size: 0 },
        { key: 'ExtractManga/w1/c1/000002.webp', size: 1024 },
      ])
      .mockResolvedValueOnce([
        { key: 'ExtractNovel/n1/index.json', size: 256 },
        { key: 'ExtractNovel/n1/placeholder_1.webp', size: 512 },
        { key: 'ExtractNovel/n1/empty.webp', size: 0 },
      ]);
    const urlService = new ResourceUrlService(storage);

    expect(urlService.resolveOptionalUrl(null)).toBeNull();
    expect(urlService.resolveOptionalUrl(undefined)).toBeNull();
    expect(urlService.resolveOptionalUrl({ key: 'Cover/abc.webp' })).toBe(
      'https://cdn.example.com/Cover/abc.webp',
    );

    await expect(urlService.getDirAllObjectUrls('ExtractManga/w1/c1/')).resolves.toEqual([
      'https://cdn.example.com/ExtractManga/w1/c1/000001.webp',
      'https://cdn.example.com/ExtractManga/w1/c1/000002.webp',
    ]);
    await expect(urlService.getDirAllObjectUrlMap('ExtractNovel/n1/')).resolves.toEqual([
      { key: 'index', url: 'https://cdn.example.com/ExtractNovel/n1/index.json' },
      {
        key: 'placeholder_1',
        url: 'https://cdn.example.com/ExtractNovel/n1/placeholder_1.webp',
      },
    ]);
  });

  it('创建资源记录落库 BigInt 大小与 Pending 状态，原子校验激活/交换/释放边界', async () => {
    const storage = createFakeStorage({
      getPresignedUploadUrl: vi
        .fn<(key: string) => Promise<string>>()
        .mockResolvedValue('https://cos.example.com/signed-put'),
    });
    const orchestrator = createFakeOrchestrator();
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    };

    const service = new ResourcesService(
      testDb.db,
      storage,
      orchestrator,
      logger as unknown as AppLoggerService,
    );

    const cover1 = await service.create({
      type: AdminResourceUploadType.Cover,
      ext: 'webp',
      size: 4096,
    });
    expect(cover1.url).toBe('https://cos.example.com/signed-put');
    expect(storage.getPresignedUploadUrl).toHaveBeenCalledWith(
      expect.stringMatching(COVER_WEBP_KEY_PATTERN),
    );

    const stored = await testDb.db.resource.findUnique({ where: { id: cover1.id } });
    expect(stored).toMatchObject({
      type: ResourceType.Cover,
      size: 4096n,
      status: ResourceStatus.Pending,
    });

    const avatar1 = await service.create({
      type: AdminResourceUploadType.Avatar,
      ext: 'png',
      size: 1024,
    });

    await expect(
      testDb.db.$transaction((tx) => service.activateInTx(avatar1.id, ResourceType.Cover, tx)),
    ).rejects.toMatchObject({ code: 'RESOURCE_INVALID', status: 400 });

    await testDb.db.$transaction((tx) => service.activateInTx(cover1.id, ResourceType.Cover, tx));
    expect((await testDb.db.resource.findUnique({ where: { id: cover1.id } }))?.status).toBe(
      ResourceStatus.Active,
    );

    await expect(
      testDb.db.$transaction((tx) => service.activateInTx(cover1.id, ResourceType.Cover, tx)),
    ).rejects.toMatchObject({ code: 'RESOURCE_INVALID', status: 400 });

    const cover2 = await service.create({
      type: AdminResourceUploadType.Cover,
      ext: 'jpg',
      size: 2048,
    });
    await testDb.db.$transaction((tx) =>
      service.swapResourceInTx(cover2.id, cover1.id, ResourceType.Cover, tx),
    );
    expect((await testDb.db.resource.findUnique({ where: { id: cover1.id } }))?.status).toBe(
      ResourceStatus.Pending,
    );
    expect((await testDb.db.resource.findUnique({ where: { id: cover2.id } }))?.status).toBe(
      ResourceStatus.Active,
    );

    const candidateId = await service.createProductCandidate(
      ContentType.Manga,
      'ExtractManga/b1/ch-1/',
      8192,
    );
    await testDb.db.$transaction((tx) =>
      service.validateAndActivateProductCandidateInTx(
        candidateId,
        'ExtractManga/b1/ch-1/',
        8192,
        tx,
      ),
    );
    expect((await testDb.db.resource.findUnique({ where: { id: candidateId } }))?.status).toBe(
      ResourceStatus.Active,
    );

    storage.getPresignedUploadUrl.mockResolvedValueOnce('');
    await expect(
      service.create({ type: AdminResourceUploadType.Cover, ext: 'webp', size: 128 }),
    ).rejects.toThrow('获取预签名上传链接失败');
  });

  it('过期资源清理按类型分派单文件与编排器目录删除，单条失败不阻断后续资源且保留未过期记录', async () => {
    const expiredAt = new Date(Date.now() - 60 * 60 * 1000);
    const recentAt = new Date();

    const itemA = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/a.png',
        size: 100n,
        status: ResourceStatus.Pending,
        updated_at: expiredAt,
      },
    });
    const itemRecent = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/recent.png',
        size: 100n,
        status: ResourceStatus.Pending,
        updated_at: recentAt,
      },
    });
    const itemC = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/c.png',
        size: 100n,
        status: ResourceStatus.Pending,
        updated_at: expiredAt,
      },
    });
    const itemExtract = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/b1/ch-1/',
        size: 2048n,
        status: ResourceStatus.Pending,
        updated_at: expiredAt,
      },
    });

    const storage = createFakeStorage({
      deleteObject: vi.fn<(key: string) => Promise<void>>(async (key) => {
        if (key === 'Cover/a.png') {
          throw new Error('cos timeout');
        }
      }),
    });
    const orchestrator = createFakeOrchestrator();
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    };

    const service = new ResourcesService(
      testDb.db,
      storage,
      orchestrator,
      logger as unknown as AppLoggerService,
    );

    const cleaned = await service.cleanExpiredResources();
    expect(cleaned).toBe(2);
    expect(storage.deleteObject).toHaveBeenCalledTimes(2);
    expect(storage.deleteObject).toHaveBeenCalledWith('Cover/a.png');
    expect(storage.deleteObject).toHaveBeenCalledWith('Cover/c.png');
    expect(orchestrator.deletePrefix).toHaveBeenCalledTimes(1);
    expect(orchestrator.deletePrefix).toHaveBeenCalledWith('ExtractManga/b1/ch-1/');
    expect(logger.warn).toHaveBeenCalledTimes(1);

    const remainingA = await testDb.db.resource.findUnique({ where: { id: itemA.id } });
    const remainingRecent = await testDb.db.resource.findUnique({ where: { id: itemRecent.id } });
    const remainingC = await testDb.db.resource.findUnique({ where: { id: itemC.id } });
    const remainingExtract = await testDb.db.resource.findUnique({ where: { id: itemExtract.id } });
    expect(remainingA?.cleanup_claimed_at).not.toBeNull();
    expect(remainingRecent?.cleanup_claimed_at).toBeNull();
    expect(remainingC).toBeNull();
    expect(remainingExtract).toBeNull();
  });
});
