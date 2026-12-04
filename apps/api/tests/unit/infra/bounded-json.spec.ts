import type { IncomingMessage } from 'node:http';
import { Readable } from 'node:stream';

import { describe, expect, it } from 'vitest';

import { collectBoundedJsonRoutes, contract } from '@moelian/contracts';

import { AppError } from '../../../src/infra/errors/app-error.ts';
import {
  DEFAULT_BOUNDED_JSON_ROUTES,
  readBoundedJsonStream,
} from '../../../src/infra/security/bounded-json.middleware.ts';

const createMockRequest = (options: {
  chunks?: ReadonlyArray<Uint8Array | string>;
  headers?: Record<string, string>;
}): IncomingMessage => {
  const stream = Readable.from(
    (options.chunks ?? []).map((chunk) =>
      typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk,
    ),
  );
  return Object.assign(stream, {
    headers: options.headers ?? { 'content-type': 'application/json' },
    httpVersionMajor: 1,
  }) as unknown as IncomingMessage;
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

describe('DEFAULT_BOUNDED_JSON_ROUTES', () => {
  it('直接从 @moelian/contracts 的 bodyLimit 元数据自动派生', () => {
    const expected = collectBoundedJsonRoutes(contract);
    expect(expected.length).toBeGreaterThan(0);
    expect(DEFAULT_BOUNDED_JSON_ROUTES).toEqual(expected);
  });
});
