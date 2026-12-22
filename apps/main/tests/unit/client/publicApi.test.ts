import { ORPCError, ResponseError } from '@orpc/client';
import { describe, expect, it, vi } from 'vitest';

import { resolveApiBaseUrl } from '#shared/utils/api-endpoint';
import { createPublicApiClient } from '~/composables/usePublicApi';
import {
  extractOrpcErrorCode,
  extractOrpcErrorStatus,
  extractRetryAfterSeconds,
} from '~/utils/orpcError';
import { getWorkDetailStatus } from '~/utils/workDetailStatus';

const simulateNuxtPayloadError = (thrown: unknown) => {
  const record =
    typeof thrown === 'object' && thrown !== null ? (thrown as Record<string, unknown>) : {};
  const statusCode =
    typeof record.statusCode === 'number'
      ? record.statusCode
      : typeof record.status === 'number'
        ? record.status
        : 500;
  const message = typeof record.message === 'string' ? record.message : '';
  return JSON.parse(JSON.stringify({ message, statusCode })) as {
    message: string;
    statusCode: number;
  };
};

describe('usePublicApi', () => {
  it('按运行端正确解析 SSR 内网地址与浏览器公网地址', () => {
    const config = {
      apiInternalBaseUrl: 'http://127.0.0.1:3001',
      public: { apiBaseUrl: 'https://api.moelian.orb.local' },
    };

    expect(resolveApiBaseUrl(config, true)).toBe('http://127.0.0.1:3001');
    expect(resolveApiBaseUrl(config, false)).toBe('https://api.moelian.orb.local');
    expect(resolveApiBaseUrl({ apiInternalBaseUrl: '  ', public: config.public }, true)).toBe(
      'https://api.moelian.orb.local',
    );
    expect(resolveApiBaseUrl({ public: {} }, false)).toBe('http://localhost:3001');

    const guardedClientConfig = {
      get apiInternalBaseUrl(): string {
        throw new Error('client must not read private apiInternalBaseUrl');
      },
      public: { apiBaseUrl: 'https://api.moelian.orb.local' },
    };
    expect(resolveApiBaseUrl(guardedClientConfig, false)).toBe('https://api.moelian.orb.local');
  });

  it('发送请求固定 credentials: omit 并按 context.keepalive 透传 keepalive', async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => new Response(null, { status: 204 }));
    const client = createPublicApiClient('https://api.moelian.orb.local', mockFetch);

    await client.analytics.record(
      {
        body: {
          kind: 'custom',
          eventId: '0195d10e-7b23-7a11-8f55-1234567890ab',
          eventCode: 'moelian.search_submit',
          properties: { keywordLength: 4 },
        },
      },
      { context: { keepalive: true } },
    );

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = mockFetch.mock.calls[0] ?? [];
    expect(calledUrl).toBe('https://api.moelian.orb.local/public/analytics/events');
    expect(calledInit).toMatchObject({
      method: 'POST',
      credentials: 'omit',
      keepalive: true,
    });

    mockFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ works: [], tags: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    const sitemap = await client.sitemap.get();
    expect(sitemap).toEqual({ works: [], tags: [] });
    const [, secondInit] = mockFetch.mock.calls[1] ?? [];
    expect(secondInit?.credentials).toBe('omit');
    expect(secondInit?.keepalive).toBeUndefined();
  });

  it('准确提取 404/409/429 错误码、状态码与 retryAfterSeconds', async () => {
    const mockFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          defined: true,
          code: 'TOO_MANY_REQUESTS',
          message: '请求过于频繁，请稍后再试',
          data: { retryAfterSeconds: 42 },
        }),
        {
          status: 429,
          headers: {
            'content-type': 'application/json',
            'retry-after': '42',
          },
        },
      ),
    );
    const client = createPublicApiClient('http://127.0.0.1:3001', mockFetch);

    let caught: unknown;
    try {
      await client.feedbacks.submit({ body: { content: '测试反馈内容' } });
    } catch (error) {
      caught = error;
    }

    expect(extractOrpcErrorCode(caught)).toBe('TOO_MANY_REQUESTS');
    expect(extractOrpcErrorStatus(caught)).toBe(429);
    expect(extractRetryAfterSeconds(caught)).toBe(42);

    const notFoundErr = new ORPCError('NOT_FOUND', { message: '资源不存在' });
    expect(extractOrpcErrorCode(notFoundErr)).toBe('NOT_FOUND');
    expect(extractOrpcErrorStatus(notFoundErr)).toBe(404);
    expect(extractRetryAfterSeconds(notFoundErr)).toBeNull();

    const headerOnly429 = new ORPCError('TOO_MANY_REQUESTS', {
      cause: new ResponseError({
        response: { status: 429, headers: { 'retry-after': '18' }, body: undefined },
      }),
    });
    expect(extractOrpcErrorStatus(headerOnly429)).toBe(429);
    expect(extractRetryAfterSeconds(headerOnly429)).toBe(18);
  });

  it('在客户端出口补齐 statusCode，经 Nuxt useAsyncData 序列化后 404/409 仍可准确识别', async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ defined: true, code: 'NOT_FOUND', message: '资源不存在' }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ defined: true, code: 'RESOURCE_NOT_READY', message: '资源处理中' }),
          {
            status: 409,
            headers: { 'content-type': 'application/json' },
          },
        ),
      );
    const client = createPublicApiClient('http://127.0.0.1:3001', mockFetch);

    let notFoundError: unknown;
    try {
      await client.works.get({ params: { id: 999999 } });
    } catch (error) {
      notFoundError = error;
    }
    expect(notFoundError).toBeInstanceOf(ORPCError);
    expect(extractOrpcErrorStatus(notFoundError)).toBe(404);
    const serialized404 = simulateNuxtPayloadError(notFoundError);
    expect(serialized404).toEqual({ message: '资源不存在', statusCode: 404 });
    expect(extractOrpcErrorStatus(serialized404)).toBe(404);
    expect(getWorkDetailStatus(false, serialized404, false)).toBe(404);

    let notReadyError: unknown;
    try {
      await client.chapters.getContent({ params: { id: 999999 } });
    } catch (error) {
      notReadyError = error;
    }
    expect(notReadyError).toBeInstanceOf(ORPCError);
    const serialized409 = simulateNuxtPayloadError(notReadyError);
    expect(serialized409).toEqual({ message: '资源处理中', statusCode: 409 });
    expect(getWorkDetailStatus(false, serialized409, false)).toBe(503);
  });

  it('SSR 服务端模式将上游 404 显式包装为受信任 NuxtError，而 409/500 继续走 503 降级', async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ defined: true, code: 'NOT_FOUND', message: '资源不存在' }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ defined: true, code: 'RESOURCE_NOT_READY', message: '资源处理中' }),
          {
            status: 409,
            headers: { 'content-type': 'application/json' },
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            defined: false,
            code: 'INTERNAL_SERVER_ERROR',
            message: 'Internal Server Error',
          }),
          {
            status: 500,
            headers: { 'content-type': 'application/json' },
          },
        ),
      );
    const serverClient = createPublicApiClient('http://127.0.0.1:3001', mockFetch, true);

    let caught404: unknown;
    try {
      await serverClient.works.get({ params: { id: 999999 } });
    } catch (error) {
      caught404 = error;
    }

    expect(caught404).toBeTruthy();
    expect(typeof caught404 === 'object' && caught404 !== null && '__nuxt_error' in caught404).toBe(
      true,
    );
    expect(extractOrpcErrorStatus(caught404)).toBe(404);
    expect(getWorkDetailStatus(false, caught404, false)).toBe(404);

    for (const expectedStatus of [409, 500] as const) {
      let caughtNon404: unknown;
      try {
        await serverClient.works.get({ params: { id: 1 } });
      } catch (error) {
        caughtNon404 = error;
      }
      expect(caughtNon404).toBeInstanceOf(ORPCError);
      expect(extractOrpcErrorStatus(caughtNon404)).toBe(expectedStatus);
      expect(getWorkDetailStatus(false, caughtNon404, false)).toBe(503);
    }
  });
});
