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

describe('CosObjectStorageService 对象存储纯原语', () => {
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

  it('listDirectoryObjects 支持空目录、1000 分页列举并拦截非法游标', async () => {
    const getBucket = vi
      .fn<
        () => Promise<{
          Contents?: Array<{ Key: string; Size: string }>;
          IsTruncated?: string;
          NextMarker?: string;
        }>
      >()
      .mockResolvedValueOnce({ Contents: [] });
    const service = createCosStorage({ getBucket });

    await expect(service.listDirectoryObjects('UploadStaging/empty/')).resolves.toEqual([]);

    const firstPage = Array.from({ length: 1000 }, (_, index) => ({
      Key: `UploadStaging/large/${String(index).padStart(4, '0')}.webp`,
      Size: '128',
    }));
    const secondPage = Array.from({ length: 5 }, (_, index) => ({
      Key: `UploadStaging/large/${String(1000 + index).padStart(4, '0')}.webp`,
      Size: '256',
    }));
    getBucket
      .mockResolvedValueOnce({
        Contents: [{ Key: 'UploadStaging/large/', Size: '0' }, ...firstPage],
        IsTruncated: 'true',
        NextMarker: 'marker-1000',
      })
      .mockResolvedValueOnce({
        Contents: secondPage,
        IsTruncated: 'false',
      });

    const objects = await service.listDirectoryObjects('UploadStaging/large');
    expect(objects).toHaveLength(1005);
    expect(objects[0]).toEqual({ key: 'UploadStaging/large/0000.webp', size: 128 });
    expect(objects[1004]).toEqual({ key: 'UploadStaging/large/1004.webp', size: 256 });

    getBucket.mockResolvedValueOnce({
      Contents: [{ Key: 'UploadStaging/bad/a.webp', Size: '10' }],
      IsTruncated: 'true',
      NextMarker: '',
    });
    await expect(service.listDirectoryObjects('UploadStaging/bad/')).rejects.toThrow(
      'COS 分页游标无效',
    );
  });

  it('deleteObjects 空数组跳过请求，非空批量删除并在部分失败时抛错', async () => {
    const deleteMultipleObject = vi
      .fn<() => Promise<{ Error?: Array<{ Key: string; Code: string }> }>>()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        Error: [{ Key: 'ExtractManga/b1/c1/000001.webp', Code: 'AccessDenied' }],
      });
    const service = createCosStorage({ deleteMultipleObject });

    await service.deleteObjects([]);
    expect(deleteMultipleObject).not.toHaveBeenCalled();

    await service.deleteObjects([
      'ExtractManga/b1/c1/000001.webp',
      'ExtractManga/b1/c1/000002.webp',
    ]);
    expect(deleteMultipleObject).toHaveBeenNthCalledWith(1, {
      Bucket: 'test-bucket',
      Region: 'ap-guangzhou',
      Objects: [
        { Key: 'ExtractManga/b1/c1/000001.webp' },
        { Key: 'ExtractManga/b1/c1/000002.webp' },
      ],
    });

    await expect(service.deleteObjects(['ExtractManga/b1/c1/000001.webp'])).rejects.toThrow(
      'COS 目录清理失败',
    );
  });

  it('getPresignedReadUrl 签发带 Sign: true 的 GET 链接并移除前导斜杠', async () => {
    const getObjectUrl = vi
      .fn<() => string>()
      .mockReturnValue('https://cos.example.com/signed-read');
    const service = createCosStorage({ getObjectUrl });

    await expect(service.getPresignedReadUrl('/UploadStaging/u1/000001.webp', 120)).resolves.toBe(
      'https://cos.example.com/signed-read',
    );
    expect(getObjectUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        Method: 'GET',
        Sign: true,
        Expires: 120,
        Bucket: 'test-bucket',
        Region: 'ap-guangzhou',
        Key: 'UploadStaging/u1/000001.webp',
      }),
      expect.any(Function),
    );
  });

  it('headObject 支持大小写无关响应头解析、404/NoSuchKey 归 null、缺 Content-Length 抛错与网络错透传', async () => {
    const headObject = vi
      .fn<() => Promise<{ ETag?: string; headers?: Record<string, unknown> }>>()
      .mockResolvedValueOnce({
        ETag: '"etag-from-prop"',
        headers: {
          'Content-Length': '2048',
          'Content-Type': 'image/webp',
        },
      })
      .mockResolvedValueOnce({
        headers: {
          'content-length': 512,
          etag: '"etag-from-header"',
        },
      })
      .mockRejectedValueOnce({ statusCode: 404 })
      .mockRejectedValueOnce({ code: 'NoSuchKey' })
      .mockResolvedValueOnce({ headers: {} })
      .mockRejectedValueOnce(new Error('cos head timeout'));

    const service = createCosStorage({ headObject });

    await expect(service.headObject('/Cover/a.webp')).resolves.toEqual({
      size: 2048,
      contentType: 'image/webp',
      etag: '"etag-from-prop"',
    });
    expect(headObject).toHaveBeenNthCalledWith(1, {
      Bucket: 'test-bucket',
      Region: 'ap-guangzhou',
      Key: 'Cover/a.webp',
    });

    await expect(service.headObject('Cover/b.webp')).resolves.toEqual({
      size: 512,
      etag: '"etag-from-header"',
    });
    await expect(service.headObject('Cover/missing-404.webp')).resolves.toBeNull();
    await expect(service.headObject('Cover/missing-key.webp')).resolves.toBeNull();
    await expect(service.headObject('Cover/no-length.webp')).rejects.toThrow(
      'COS 对象元信息缺少合法 Content-Length',
    );
    await expect(service.headObject('Cover/err.webp')).rejects.toThrow('cos head timeout');
  });

  it('putObject 将中文 Emoji UTF-8 字符串与切片 Uint8Array 归一化为 Buffer 并传递精确 ContentLength', async () => {
    const putObject = vi
      .fn<(params: Record<string, unknown>) => Promise<void>>()
      .mockResolvedValue();
    const service = createCosStorage({ putObject });

    const novelText = JSON.stringify([{ type: 'text', content: '中文正文🌸' }]);
    const expectedUtf8Bytes = Buffer.byteLength(novelText, 'utf8');
    await service.putObject(
      '/ExtractNovel/n1/index.json',
      novelText,
      'application/json; charset=utf-8',
    );

    expect(putObject).toHaveBeenNthCalledWith(1, {
      Bucket: 'test-bucket',
      Region: 'ap-guangzhou',
      Key: 'ExtractNovel/n1/index.json',
      Body: Buffer.from(novelText, 'utf8'),
      ContentLength: expectedUtf8Bytes,
      ContentType: 'application/json; charset=utf-8',
    });

    const rawBuffer = new Uint8Array([0, 1, 2, 3, 4, 5]).subarray(2, 5);
    await service.putObject('Cover/slice.webp', rawBuffer, 'image/webp');
    const secondCall = putObject.mock.calls[1]?.[0];
    expect(Buffer.isBuffer(secondCall?.['Body'])).toBe(true);
    expect(secondCall).toMatchObject({
      Key: 'Cover/slice.webp',
      ContentLength: 3,
      ContentType: 'image/webp',
    });
    expect(secondCall?.['Body']).toEqual(Buffer.from([2, 3, 4]));
  });

  it('全部原语统一剥离前导斜杠、readTextObject 防御 maxBytes <= 0 且将 COS 纯对象错误归一化为标准 Error', async () => {
    const cosGatewayError = { code: '503', statusCode: 503, message: 'Service Unavailable' };
    const putObjectCopy = vi
      .fn<(params: Record<string, unknown>) => Promise<Record<string, never>>>()
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(cosGatewayError);
    const headObject = vi
      .fn<() => Promise<{ headers?: Record<string, unknown> }>>()
      .mockResolvedValueOnce({ headers: { 'content-length': '12' } })
      .mockRejectedValueOnce({ statusCode: 404 })
      .mockRejectedValueOnce(cosGatewayError);
    const getObject = vi.fn<() => Promise<{ Body: string }>>();
    const deleteObject = vi
      .fn<(params: Record<string, unknown>) => Promise<{ statusCode: number }>>()
      .mockResolvedValueOnce({ statusCode: 204 });
    const deleteMultipleObject = vi
      .fn<(params: Record<string, unknown>) => Promise<Record<string, never>>>()
      .mockResolvedValueOnce({});

    const service = createCosStorage({
      putObjectCopy,
      headObject,
      getObject,
      deleteObject,
      deleteMultipleObject,
    });

    await service.copyObject('/UploadStaging/u1/a.webp', '/ExtractManga/w1/000001.webp');
    expect(putObjectCopy).toHaveBeenNthCalledWith(1, {
      Bucket: 'test-bucket',
      Region: 'ap-guangzhou',
      Key: 'ExtractManga/w1/000001.webp',
      CopySource: 'test-bucket.cos.ap-guangzhou.myqcloud.com/UploadStaging/u1/a.webp',
    });

    await expect(service.readTextObject('/ExtractNovel/n1/index.json', 0)).resolves.toBe('');
    await expect(service.readTextObject('/ExtractNovel/missing/index.json', 0)).resolves.toBeNull();
    expect(getObject).not.toHaveBeenCalled();

    await service.deleteObject('/Cover/a.webp');
    expect(deleteObject).toHaveBeenCalledWith({
      Bucket: 'test-bucket',
      Region: 'ap-guangzhou',
      Key: 'Cover/a.webp',
    });

    await service.deleteObjects(['/Cover/a.webp']);
    expect(deleteMultipleObject).toHaveBeenCalledWith({
      Bucket: 'test-bucket',
      Region: 'ap-guangzhou',
      Objects: [{ Key: 'Cover/a.webp' }],
    });

    const copyError = await service
      .copyObject('src.webp', 'dest.webp')
      .catch((error: unknown) => error);
    expect(copyError).toBeInstanceOf(Error);
    expect(copyError).toMatchObject({ cause: cosGatewayError });

    const headError = await service
      .headObject('Cover/err-503.webp')
      .catch((error: unknown) => error);
    expect(headError).toBeInstanceOf(Error);
    expect(headError).toMatchObject({ cause: cosGatewayError });
  });
});
