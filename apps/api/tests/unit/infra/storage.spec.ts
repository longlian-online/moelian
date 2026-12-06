import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { CosObjectStorageService } from '#infra/storage/cos-object-storage.service.ts';

const createCosStorage = (mockClient: Record<string, unknown>): CosObjectStorageService => {
  const config = {
    cos: {
      secretId: 'test-secret-id',
      secretKey: 'test-secret-key',
      bucket: 'test-bucket',
      region: 'ap-guangzhou',
      url: 'https://cdn.example.com',
      domain: 'cdn.example.com',
    },
  } as unknown as AppConfigService;
  const logger = {
    info: vi.fn<() => void>(),
    warn: vi.fn<() => void>(),
    error: vi.fn<() => void>(),
    debug: vi.fn<() => void>(),
  } as unknown as AppLoggerService;

  const service = new CosObjectStorageService(config, logger);
  Reflect.set(service, 'client', mockClient);
  return service;
};

describe('CosObjectStorageService 对象存储原语与模板方法', () => {
  it('getPresignedUploadUrl 返回异步预签名地址，readTextObject 消化 404/NoSuchKey 为 null', async () => {
    const getObjectUrl = vi.fn<() => string>().mockReturnValue('https://cos.example.com/signed');
    const getObject = vi
      .fn<() => Promise<{ Body: Buffer | string }>>()
      .mockResolvedValueOnce({ Body: Buffer.from('hello', 'utf8') })
      .mockRejectedValueOnce({ statusCode: 404 })
      .mockRejectedValueOnce({ code: 'NoSuchKey' })
      .mockRejectedValueOnce(new Error('network failure'));

    const service = createCosStorage({ getObjectUrl, getObject });

    await expect(service.getPresignedUploadUrl('Cover/a.webp', 600)).resolves.toBe(
      'https://cos.example.com/signed',
    );
    expect(getObjectUrl).toHaveBeenCalledWith(
      expect.objectContaining({ Method: 'PUT', Expires: 600, Key: 'Cover/a.webp' }),
      expect.any(Function),
    );

    await expect(service.readTextObject('ExtractNovel/a/index.json', 1024)).resolves.toBe('hello');
    await expect(
      service.readTextObject('ExtractNovel/missing/index.json', 1024),
    ).resolves.toBeNull();
    await expect(
      service.readTextObject('ExtractNovel/missing2/index.json', 1024),
    ).resolves.toBeNull();
    await expect(service.readTextObject('ExtractNovel/err/index.json', 1024)).rejects.toThrow(
      'network failure',
    );
  });

  it('deleteObject 在 204 时成功，非 204 时抛错', async () => {
    const deleteObject = vi
      .fn<() => Promise<{ statusCode: number }>>()
      .mockResolvedValueOnce({ statusCode: 204 })
      .mockResolvedValueOnce({ statusCode: 500 });
    const service = createCosStorage({ deleteObject });

    await expect(service.deleteObject('Cover/a.webp')).resolves.toBeUndefined();
    expect(deleteObject).toHaveBeenCalledWith({
      Bucket: 'test-bucket',
      Region: 'ap-guangzhou',
      Key: 'Cover/a.webp',
    });

    await expect(service.deleteObject('Cover/b.webp')).rejects.toThrow('COS 文件清理失败');
  });

  it('deleteDirectory 空目录跳过批量删，超过 1000 个对象按 1000 上限分批删除', async () => {
    const getBucket = vi
      .fn<
        () => Promise<{
          Contents?: Array<{ Key: string; Size: string }>;
          IsTruncated?: string;
          NextMarker?: string;
        }>
      >()
      .mockResolvedValueOnce({ Contents: [] });
    const deleteMultipleObject = vi
      .fn<() => Promise<{ Error?: Array<unknown> }>>()
      .mockResolvedValue({});
    const service = createCosStorage({ getBucket, deleteMultipleObject });

    await service.deleteDirectory('UploadStaging/empty/');
    expect(deleteMultipleObject).not.toHaveBeenCalled();

    const firstPage = Array.from({ length: 1000 }, (_, index) => ({
      Key: `UploadStaging/large/${String(index).padStart(4, '0')}.webp`,
      Size: '128',
    }));
    const secondPage = Array.from({ length: 5 }, (_, index) => ({
      Key: `UploadStaging/large/${String(1000 + index).padStart(4, '0')}.webp`,
      Size: '128',
    }));
    getBucket
      .mockResolvedValueOnce({
        Contents: firstPage,
        IsTruncated: 'true',
        NextMarker: 'marker-1000',
      })
      .mockResolvedValueOnce({
        Contents: secondPage,
        IsTruncated: 'false',
      });

    await service.deleteDirectory('UploadStaging/large/');
    expect(deleteMultipleObject).toHaveBeenCalledTimes(2);
    expect(deleteMultipleObject).toHaveBeenNthCalledWith(1, {
      Bucket: 'test-bucket',
      Region: 'ap-guangzhou',
      Objects: firstPage.map((item) => ({ Key: item.Key })),
    });
    expect(deleteMultipleObject).toHaveBeenNthCalledWith(2, {
      Bucket: 'test-bucket',
      Region: 'ap-guangzhou',
      Objects: secondPage.map((item) => ({ Key: item.Key })),
    });
  });

  it('deleteDirectory 返回部分删除错误时抛错，getDirAllObjectUrlMap 按 stem 映射公开读 URL', async () => {
    const getBucket = vi
      .fn<() => Promise<{ Contents: Array<{ Key: string; Size: string }> }>>()
      .mockResolvedValueOnce({
        Contents: [{ Key: 'ExtractManga/b1/c1/000001.webp', Size: '100' }],
      })
      .mockResolvedValueOnce({
        Contents: [
          { Key: 'ExtractNovel/n1/index.json', Size: '256' },
          { Key: 'ExtractNovel/n1/fig-1.webp', Size: '512' },
          { Key: 'ExtractNovel/n1/empty.webp', Size: '0' },
        ],
      });
    const deleteMultipleObject = vi
      .fn<() => Promise<{ Error: Array<{ Key: string; Code: string }> }>>()
      .mockResolvedValueOnce({
        Error: [{ Key: 'ExtractManga/b1/c1/000001.webp', Code: 'AccessDenied' }],
      });
    const service = createCosStorage({ getBucket, deleteMultipleObject });

    await expect(service.deleteDirectory('ExtractManga/b1/c1/')).rejects.toThrow(
      'COS 目录清理失败',
    );

    await expect(service.getDirAllObjectUrlMap('ExtractNovel/n1/')).resolves.toEqual([
      { key: 'index', url: 'https://cdn.example.com/ExtractNovel/n1/index.json' },
      { key: 'fig-1', url: 'https://cdn.example.com/ExtractNovel/n1/fig-1.webp' },
    ]);
  });
});
