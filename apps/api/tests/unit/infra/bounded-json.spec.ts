import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';

import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import { AppError } from '#infra/errors/app-error.ts';
import type { ErrorHandlerService } from '#infra/errors/error-handler.service.ts';
import {
  BoundedJsonMiddleware,
  DEFAULT_BOUNDED_JSON_ROUTES,
  readBoundedJsonStream,
} from '#infra/security/bounded-json.middleware.ts';
import type { BoundedJsonRequest } from '#infra/security/bounded-json.middleware.ts';
import { collectBoundedJsonRoutes, contract } from '@moelian/contracts';

const createMockRequest = (options: {
  chunks?: ReadonlyArray<Uint8Array | string>;
  headers?: Record<string, string>;
  method?: string;
  url?: string;
}): BoundedJsonRequest => {
  const stream = Readable.from(
    (options.chunks ?? []).map((chunk) =>
      typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk,
    ),
  );
  return Object.assign(stream, {
    method: options.method ?? 'POST',
    url: options.url ?? '/test',
    headers: options.headers ?? { 'content-type': 'application/json' },
    httpVersionMajor: 1,
  }) as unknown as BoundedJsonRequest;
};

describe('readBoundedJsonStream', () => {
  it('解析合法且在字节上限内的 UTF-8 JSON', async () => {
    const req = createMockRequest({
      chunks: ['{"message":"', 'hello"}'],
      headers: { 'content-type': 'application/json; charset=utf-8' },
    });

    await expect(readBoundedJsonStream(req, 64)).resolves.toEqual({ message: 'hello' });
  });

  it('拒绝非 JSON Content-Type 或压缩 Content-Encoding（415）', async () => {
    const wrongType = createMockRequest({
      chunks: ['hello'],
      headers: { 'content-type': 'text/plain' },
    });
    await expect(readBoundedJsonStream(wrongType, 64)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AppError && err.status === 415 && err.code === 'UNSUPPORTED_MEDIA_TYPE',
    );

    const gzipReq = createMockRequest({
      chunks: ['{"ok":true}'],
      headers: { 'content-type': 'application/json', 'content-encoding': 'gzip' },
    });
    await expect(readBoundedJsonStream(gzipReq, 64)).rejects.toMatchObject({
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    });
  });

  it('依据 Content-Length 或流式分片累计超限拒绝请求（413）', async () => {
    const headerTooLarge = createMockRequest({
      chunks: ['{}'],
      headers: { 'content-type': 'application/json', 'content-length': '128' },
    });
    await expect(readBoundedJsonStream(headerTooLarge, 64)).rejects.toMatchObject({
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
    });

    const streamTooLarge = createMockRequest({
      chunks: [Buffer.alloc(40, 'a'), Buffer.alloc(40, 'b')],
      headers: { 'content-type': 'application/json' },
    });
    await expect(readBoundedJsonStream(streamTooLarge, 64)).rejects.toMatchObject({
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
    });
  });

  it('拒绝非法 UTF-8 或损坏 JSON（400）', async () => {
    const badUtf8 = createMockRequest({
      chunks: [new Uint8Array([0xff, 0xfe])],
    });
    await expect(readBoundedJsonStream(badUtf8, 64)).rejects.toMatchObject({
      status: 400,
      code: 'BAD_REQUEST',
    });

    const badJson = createMockRequest({
      chunks: ['{"broken":'],
    });
    await expect(readBoundedJsonStream(badJson, 64)).rejects.toMatchObject({
      status: 400,
      code: 'BAD_REQUEST',
    });
  });

  it('allowEmptyBody 模式下空请求体返回 undefined，非空非 JSON 载荷仍返回 415', async () => {
    const emptyWithJsonHeader = createMockRequest({
      chunks: [],
      headers: { 'content-type': 'application/json' },
    });
    await expect(
      readBoundedJsonStream(emptyWithJsonHeader, 64, { allowEmptyBody: true }),
    ).resolves.toBeUndefined();

    const nonEmptyWithoutHeader = createMockRequest({
      chunks: ['plain-body'],
      headers: {},
    });
    await expect(
      readBoundedJsonStream(nonEmptyWithoutHeader, 64, { allowEmptyBody: true }),
    ).rejects.toMatchObject({
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    });
  });
});

describe('BoundedJsonMiddleware & DEFAULT_BOUNDED_JSON_ROUTES', () => {
  it('直接从 @moelian/contracts 的 bodyLimit 元数据自动派生 10 条受限路由', () => {
    const expected = collectBoundedJsonRoutes(contract);
    expect(expected).toHaveLength(10);
    expect(DEFAULT_BOUNDED_JSON_ROUTES).toEqual(expected);
  });

  it('支持 OpenAPI {param} 动态路径模板匹配，对超 64 KB 的章节重排请求严格拦截 413', async () => {
    const writeNodeErrorResponse =
      vi.fn<(req: IncomingMessage, res: ServerResponse, error: unknown) => void>();
    const errorHandler = {
      writeNodeErrorResponse,
    } as unknown as ErrorHandlerService;

    const middleware = new BoundedJsonMiddleware(errorHandler);
    const next = vi.fn<() => void>();
    const res = {} as ServerResponse;

    const oversizedPayload = JSON.stringify({
      chapterIds: Array.from({ length: 15_000 }, (_, i) => i + 1),
    });
    expect(Buffer.byteLength(oversizedPayload, 'utf8')).toBeGreaterThan(64 * 1024);

    const oversizedReq = createMockRequest({
      method: 'PUT',
      url: '/admin/works/42/chapters/reorder?foo=bar',
      chunks: [oversizedPayload],
      headers: { 'content-type': 'application/json' },
    });

    await middleware.use(oversizedReq, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(writeNodeErrorResponse).toHaveBeenCalledTimes(1);
    const errorArg = writeNodeErrorResponse.mock.calls[0]?.[2];
    expect(errorArg).toMatchObject({ status: 413, code: 'PAYLOAD_TOO_LARGE' });

    const validReq = createMockRequest({
      method: 'PUT',
      url: '/admin/works/42/chapters/reorder',
      chunks: [JSON.stringify({ chapterIds: [1, 2, 3] })],
      headers: { 'content-type': 'application/json' },
    });
    await middleware.use(validReq, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(validReq.body).toEqual({ chapterIds: [1, 2, 3] });

    const stagingIndexOversized = createMockRequest({
      method: 'PUT',
      url: '/admin/staging-units/01950000-0000-7000-8000-000000000001/novel-index',
      chunks: ['{}'],
      headers: {
        'content-type': 'application/json',
        'content-length': String(10 * 1024 * 1024 + 1),
      },
    });
    await middleware.use(stagingIndexOversized, res, next);
    expect(writeNodeErrorResponse).toHaveBeenCalledTimes(2);
    expect(writeNodeErrorResponse.mock.calls[1]?.[2]).toMatchObject({
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
    });

    const chapterIndexOversized = createMockRequest({
      method: 'PUT',
      url: '/admin/chapters/42/novel-index',
      chunks: ['{}'],
      headers: {
        'content-type': 'application/json',
        'content-length': String(10 * 1024 * 1024 + 1),
      },
    });
    await middleware.use(chapterIndexOversized, res, next);
    expect(writeNodeErrorResponse).toHaveBeenCalledTimes(3);
    expect(writeNodeErrorResponse.mock.calls[2]?.[2]).toMatchObject({
      status: 413,
      code: 'PAYLOAD_TOO_LARGE',
    });
  });

  it('仅在非生产且 STORAGE_DRIVER=local 时放行 PUT /__dev/storage/* 二进制直传', async () => {
    const writeNodeErrorResponse =
      vi.fn<(req: IncomingMessage, res: ServerResponse, error: unknown) => void>();
    const errorHandler = {
      writeNodeErrorResponse,
    } as unknown as ErrorHandlerService;
    const res = {} as ServerResponse;

    const devLocalConfig = {
      isLocalStorageDevEnabled: true,
    } as unknown as AppConfigService;
    const devLocalMiddleware = new BoundedJsonMiddleware(errorHandler, undefined, devLocalConfig);
    const localNext = vi.fn<() => void>();
    const binaryReq = createMockRequest({
      method: 'PUT',
      url: '/__dev/storage/Cover/sample.webp?expires=9999999999&sig=abc',
      chunks: [new Uint8Array([0x52, 0x49, 0x46, 0x46])],
      headers: { 'content-type': 'image/webp' },
    });
    await devLocalMiddleware.use(binaryReq, res, localNext);
    expect(localNext).toHaveBeenCalledTimes(1);
    expect(writeNodeErrorResponse).not.toHaveBeenCalled();

    const devCosConfig = {
      isLocalStorageDevEnabled: false,
    } as unknown as AppConfigService;
    const devCosMiddleware = new BoundedJsonMiddleware(errorHandler, undefined, devCosConfig);
    const cosNext = vi.fn<() => void>();
    const cosBinaryReq = createMockRequest({
      method: 'PUT',
      url: '/__dev/storage/Cover/sample.webp',
      chunks: [new Uint8Array([0x52, 0x49, 0x46, 0x46])],
      headers: { 'content-type': 'image/webp' },
    });
    await devCosMiddleware.use(cosBinaryReq, res, cosNext);
    expect(cosNext).not.toHaveBeenCalled();
    expect(writeNodeErrorResponse).toHaveBeenCalledTimes(1);
    expect(writeNodeErrorResponse.mock.calls[0]?.[2]).toMatchObject({
      status: 415,
      code: 'UNSUPPORTED_MEDIA_TYPE',
    });

    const prodConfig = {
      isLocalStorageDevEnabled: false,
    } as unknown as AppConfigService;
    const prodMiddleware = new BoundedJsonMiddleware(errorHandler, undefined, prodConfig);
    const prodNext = vi.fn<() => void>();
    const prodBinaryReq = createMockRequest({
      method: 'PUT',
      url: '/__dev/storage/Cover/sample.webp',
      chunks: [new Uint8Array([0x52, 0x49, 0x46, 0x46])],
      headers: { 'content-type': 'image/webp' },
    });
    await prodMiddleware.use(prodBinaryReq, res, prodNext);
    expect(prodNext).not.toHaveBeenCalled();
    expect(writeNodeErrorResponse).toHaveBeenCalledTimes(2);
  });
});
