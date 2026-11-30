import { describe, expect, it, vi } from 'vitest';

import { ResourceType } from '@moelian/contracts/common';
import type { Resource } from '@moelian/db';
import { Status } from '@moelian/db';

import type { CosService } from '../../../src/infra/cos/cos.service.ts';
import type { AppLoggerService } from '../../../src/infra/observability/logger.service.ts';
import { ResourceUrlService } from '../../../src/modules/resources/resource-url.service.ts';
import type { ResourcesRepository } from '../../../src/modules/resources/resources.repository.ts';
import { ResourcesService } from '../../../src/modules/resources/resources.service.ts';

const COVER_WEBP_KEY_PATTERN = /^Cover\/.+\.webp$/;

const createResourceFixture = (overrides?: Partial<Resource>): Resource => ({
  id: 11,
  type: ResourceType.Cover,
  key: 'Cover/sample.png',
  name: 'sample',
  ext: 'png',
  size: 2048,
  created_at: new Date('2026-11-01T00:00:00.000Z'),
  updated_at: new Date('2026-11-01T00:00:00.000Z'),
  status: Status.Disable,
  cleanup_claimed_at: null,
  ...overrides,
});

describe('ResourceUrlService & ResourcesService', () => {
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

  it('创建资源记录并返回 300s 预签名直传地址', async () => {
    const repository = {
      create: vi.fn<() => Promise<Resource>>().mockResolvedValue(createResourceFixture({ id: 42 })),
      findById: vi.fn<() => Promise<Resource | null>>(),
      listExpired: vi.fn<() => Promise<Array<Resource>>>(),
      claimExpired: vi.fn<() => Promise<boolean>>(),
      deleteById: vi.fn<() => Promise<void>>(),
    };
    const cos = {
      getPresignedUploadUrl: vi
        .fn<(key: string) => string>()
        .mockReturnValue('https://cos.example.com/signed-put'),
      deleteObjectByKey: vi.fn<() => Promise<void>>(),
    };
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    };

    const service = new ResourcesService(
      repository as unknown as ResourcesRepository,
      cos as unknown as CosService,
      logger as unknown as AppLoggerService,
    );

    const result = await service.create({
      type: ResourceType.Cover,
      ext: 'webp',
      size: 4096,
    });
    expect(result).toEqual({
      id: 42,
      url: 'https://cos.example.com/signed-put',
    });
    expect(repository.create).toHaveBeenCalledTimes(1);
    expect(cos.getPresignedUploadUrl).toHaveBeenCalledWith(
      expect.stringMatching(COVER_WEBP_KEY_PATTERN),
    );
  });

  it('过期资源清理按序抢占，单条 COS 删除失败不阻断后续资源', async () => {
    const itemA = createResourceFixture({ id: 1, key: 'Cover/a.png' });
    const itemB = createResourceFixture({ id: 2, key: 'Cover/b.png' });
    const itemC = createResourceFixture({ id: 3, key: 'Cover/c.png' });

    const repository = {
      create: vi.fn<() => Promise<Resource>>(),
      findById: vi.fn<() => Promise<Resource | null>>(),
      listExpired: vi.fn<() => Promise<Array<Resource>>>().mockResolvedValue([itemA, itemB, itemC]),
      claimExpired: vi
        .fn<() => Promise<boolean>>()
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false) // 已被并发任务抢占
        .mockResolvedValueOnce(true),
      deleteById: vi.fn<() => Promise<void>>().mockResolvedValue(),
    };
    const cos = {
      getPresignedUploadUrl: vi.fn<() => string>(),
      deleteObjectByKey: vi
        .fn<(key: string) => Promise<void>>()
        .mockRejectedValueOnce(new Error('cos timeout'))
        .mockResolvedValueOnce(),
    };
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    };

    const service = new ResourcesService(
      repository as unknown as ResourcesRepository,
      cos as unknown as CosService,
      logger as unknown as AppLoggerService,
    );

    const cleaned = await service.cleanExpiredResources();
    expect(cleaned).toBe(1);
    expect(cos.deleteObjectByKey).toHaveBeenCalledTimes(2);
    expect(cos.deleteObjectByKey).toHaveBeenNthCalledWith(1, 'Cover/a.png');
    expect(cos.deleteObjectByKey).toHaveBeenNthCalledWith(2, 'Cover/c.png');
    expect(repository.deleteById).toHaveBeenCalledTimes(1);
    expect(repository.deleteById).toHaveBeenCalledWith(3);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
