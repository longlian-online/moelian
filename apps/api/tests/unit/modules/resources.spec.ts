import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ResourceType } from '@moelian/contracts/common';
import { Status } from '@moelian/db';

import type { CosService } from '../../../src/infra/cos/cos.service.ts';
import type { AppLoggerService } from '../../../src/infra/observability/logger.service.ts';
import { ResourceUrlService } from '../../../src/modules/resources/resource-url.service.ts';
import { ResourcesService } from '../../../src/modules/resources/resources.service.ts';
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

  it('ResourceUrlService 统一拼装资源链接与默认图兜底', () => {
    const cos = {
      getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
    } as unknown as CosService;
    const urlService = new ResourceUrlService(cos);

    expect(urlService.defaultKey(ResourceType.Cover)).toBe('Default/Cover');
    expect(urlService.resolveUrl(null, ResourceType.Avatar)).toBe(
      'https://cdn.example.com/Default/Avatar',
    );
    expect(urlService.resolveUrl({ key: 'Cover/abc.webp' }, ResourceType.Cover)).toBe(
      'https://cdn.example.com/Cover/abc.webp',
    );
  });

  it('创建资源记录落库（初始禁用）并返回 300s 预签名直传地址', async () => {
    const cos = {
      getPresignedUploadUrl: vi
        .fn<(key: string) => string>()
        .mockReturnValue('https://cos.example.com/signed-put'),
      deleteObject: vi.fn<() => Promise<void>>(),
      deleteDirectory: vi.fn<() => Promise<void>>(),
    };
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    };

    const service = new ResourcesService(
      testDb.db,
      cos as unknown as CosService,
      logger as unknown as AppLoggerService,
    );

    const result = await service.create({
      type: ResourceType.Cover,
      ext: 'webp',
      size: 4096,
    });
    expect(result.url).toBe('https://cos.example.com/signed-put');
    expect(cos.getPresignedUploadUrl).toHaveBeenCalledWith(
      expect.stringMatching(COVER_WEBP_KEY_PATTERN),
    );

    const stored = await testDb.db.resource.findUnique({ where: { id: result.id } });
    expect(stored).toMatchObject({
      type: ResourceType.Cover,
      ext: 'webp',
      size: 4096,
      status: Status.Disable,
    });

    cos.getPresignedUploadUrl.mockReturnValueOnce('');
    await expect(
      service.create({ type: ResourceType.Cover, ext: 'webp', size: 128 }),
    ).rejects.toThrow('获取预签名上传链接失败');
  });

  it('过期资源清理按类型分派单文件与目录删除，单条失败不阻断后续资源且保留未过期记录', async () => {
    const expiredAt = new Date(Date.now() - 60 * 60 * 1000);
    const recentAt = new Date();

    const itemA = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/a.png',
        name: 'a',
        ext: 'png',
        size: 100,
        status: Status.Disable,
        updated_at: expiredAt,
      },
    });
    const itemRecent = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/recent.png',
        name: 'recent',
        ext: 'png',
        size: 100,
        status: Status.Disable,
        updated_at: recentAt,
      },
    });
    const itemC = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/c.png',
        name: 'c',
        ext: 'png',
        size: 100,
        status: Status.Disable,
        updated_at: expiredAt,
      },
    });
    const itemExtract = await testDb.db.resource.create({
      data: {
        type: ResourceType.ExtractManga,
        key: 'ExtractManga/b1/ch-1/',
        name: 'ExtractManga/b1/ch-1/',
        ext: '',
        size: 2048,
        status: Status.Disable,
        updated_at: expiredAt,
      },
    });

    const cos = {
      getPresignedUploadUrl: vi.fn<() => string>(),
      deleteObject: vi.fn<(key: string) => Promise<void>>(async (key) => {
        if (key === 'Cover/a.png') {
          throw new Error('cos timeout');
        }
      }),
      deleteDirectory: vi.fn<(prefix: string) => Promise<void>>().mockResolvedValue(),
    };
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    };

    const service = new ResourcesService(
      testDb.db,
      cos as unknown as CosService,
      logger as unknown as AppLoggerService,
    );

    const cleaned = await service.cleanExpiredResources();
    expect(cleaned).toBe(2);
    expect(cos.deleteObject).toHaveBeenCalledTimes(2);
    expect(cos.deleteObject).toHaveBeenCalledWith('Cover/a.png');
    expect(cos.deleteObject).toHaveBeenCalledWith('Cover/c.png');
    expect(cos.deleteDirectory).toHaveBeenCalledTimes(1);
    expect(cos.deleteDirectory).toHaveBeenCalledWith('ExtractManga/b1/ch-1/');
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
