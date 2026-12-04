import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '../../../src/infra/config/app-config.service.ts';
import { CosService } from '../../../src/infra/cos/cos.service.ts';
import type { AppLoggerService } from '../../../src/infra/observability/logger.service.ts';

const createCosService = (mockClient: Record<string, unknown>): CosService => {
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

  const service = new CosService(config, logger);
  Reflect.set(service, 'client', mockClient);
  return service;
};

describe('CosService 对象与目录删除原语', () => {
  it('deleteObject 在 204 时成功，非 204 时抛错', async () => {
    const deleteObject = vi
      .fn<() => Promise<{ statusCode: number }>>()
      .mockResolvedValueOnce({ statusCode: 204 })
      .mockResolvedValueOnce({ statusCode: 500 });
    const service = createCosService({ deleteObject });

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
    const service = createCosService({ getBucket, deleteMultipleObject });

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

  it('deleteDirectory 返回部分删除错误时抛错', async () => {
    const getBucket = vi.fn<() => Promise<{ Contents: Array<{ Key: string; Size: string }> }>>();
    getBucket.mockResolvedValueOnce({
      Contents: [{ Key: 'ExtractManga/b1/c1/000001.webp', Size: '100' }],
    });
    const deleteMultipleObject = vi
      .fn<() => Promise<{ Error: Array<{ Key: string; Code: string }> }>>()
      .mockResolvedValueOnce({
        Error: [{ Key: 'ExtractManga/b1/c1/000001.webp', Code: 'AccessDenied' }],
      });
    const service = createCosService({ getBucket, deleteMultipleObject });

    await expect(service.deleteDirectory('ExtractManga/b1/c1/')).rejects.toThrow(
      'COS 目录清理失败',
    );
  });
});
