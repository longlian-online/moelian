import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import type { CdnUrlSigner } from '#infra/storage/cdn-url-signer.ts';
import type { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import type { StorageDirectoryObject } from '@moelian/upload-engine/server';

const createEnvConfig = (keyPrefix = 'moelian'): AppConfigService =>
  ({
    redis: { url: 'redis://localhost:6379', keyPrefix },
  }) as unknown as AppConfigService;

describe('ResourceUrlService COS 目录 Redis 缓存', () => {
  it('命中 Redis 缓存时跳过 COS listDirectoryObjects，且每次仍动态签发最新 URL', async () => {
    const store = new Map<string, string>();
    const getMock = vi.fn<(key: string) => Promise<string | null>>((key) =>
      Promise.resolve(store.get(key) ?? null),
    );
    const setMock = vi.fn<(key: string, value: string, mode: string, ttl: number) => Promise<'OK'>>(
      (key, value) => {
        store.set(key, value);
        return Promise.resolve('OK');
      },
    );
    const redis = { get: getMock, set: setMock } as unknown as Redis;

    const listDirectoryObjects = vi
      .fn<() => Promise<Array<StorageDirectoryObject>>>()
      .mockResolvedValue([
        { key: 'ExtractManga/w1/c1/000001.webp', size: 512 },
        { key: 'ExtractManga/w1/c1/000002.webp', size: 1024 },
      ]);
    const storage = {
      listDirectoryObjects,
      getPublicReadUrl: (key: string) => `https://origin.example.com/${key}`,
    } as unknown as ObjectStorageService;

    let signCounter = 0;
    const cdnSigner = {
      isEnabled: true,
      sign: vi.fn<(key: string) => string>((key) => {
        signCounter += 1;
        return `https://cdn.example.com/${key}?sign=${signCounter}`;
      }),
      buildUnsignedStyleUrl: vi.fn<() => string>(),
    } as unknown as CdnUrlSigner;

    const service = new ResourceUrlService(storage, cdnSigner, redis, createEnvConfig('prod'));

    const first = await service.getDirAllObjectEntries('ExtractManga/w1/c1/');
    const second = await service.getDirAllObjectEntries('ExtractManga/w1/c1/');

    expect(listDirectoryObjects).toHaveBeenCalledTimes(1);
    expect(setMock).toHaveBeenCalledWith(
      'prod:cos:dir:ExtractManga/w1/c1/',
      expect.any(String),
      'EX',
      1800,
    );
    expect(first[0]?.url).toBe('https://cdn.example.com/ExtractManga/w1/c1/000001.webp?sign=1');
    expect(second[0]?.url).toBe('https://cdn.example.com/ExtractManga/w1/c1/000001.webp?sign=3');
  });

  it('Redis 读写抛错时记录告警并无感回源 COS', async () => {
    const warn = vi.fn<(...args: Array<unknown>) => void>();
    const redis = {
      get: vi.fn<() => Promise<string | null>>().mockRejectedValue(new Error('redis timeout')),
      set: vi.fn<() => Promise<'OK'>>().mockRejectedValue(new Error('redis timeout')),
    } as unknown as Redis;

    const listDirectoryObjects = vi
      .fn<() => Promise<Array<StorageDirectoryObject>>>()
      .mockResolvedValue([{ key: 'ExtractNovel/n1/placeholder_1.webp', size: 256 }]);
    const storage = {
      listDirectoryObjects,
      getPublicReadUrl: (key: string) => `https://origin.example.com/${key}`,
    } as unknown as ObjectStorageService;

    const service = new ResourceUrlService(storage, undefined, redis, createEnvConfig(), {
      warn,
    } as unknown as AppLoggerService);

    const urls = await service.getDirAllObjectUrlMap('ExtractNovel/n1/');
    expect(urls).toEqual([
      {
        key: 'placeholder_1',
        url: 'https://origin.example.com/ExtractNovel/n1/placeholder_1.webp',
      },
    ]);
    expect(listDirectoryObjects).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
