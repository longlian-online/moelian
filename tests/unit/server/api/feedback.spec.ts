import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { gzipSync } from 'node:zlib';

import {
  createApp,
  createRouter,
  defineEventHandler,
  getHeader,
  setHeader,
  toNodeListener,
  toWebHandler,
} from 'h3';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import { findRateLimitOverride, reserveRateLimit } from '#server/repository/rate-limit';
import { submitFeedback } from '#server/service/feedback';
import { readBoundedJson } from '#server/utils/bounded-json';
import { defineWrappedResponseHandler } from '#server/utils/handler';
import { defineRateLimitedHandler } from '#server/utils/rate-limit';

vi.mock('#server/service/feedback', () => ({ submitFeedback: vi.fn<typeof submitFeedback>() }));
vi.mock('#server/repository/rate-limit', () => ({
  findRateLimitOverride:
    vi.fn<() => Promise<{ windowSeconds: number; maxRequests: number } | null>>(),
  reserveRateLimit: vi.fn<typeof reserveRateLimit>(),
}));
vi.mock('#server/lib/winston', () => ({ default: { error: vi.fn<(message: string) => void>() } }));
vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => ({ feedback: { rateLimit: {} }, rateLimit: {} }),
}));

const path = '/api/web/feedback';
const app = createApp();
const server = createServer(toNodeListener(app));
let url: string;

beforeAll(async () => {
  for (const [name, value] of Object.entries({
    defineEventHandler,
    defineRateLimitedHandler,
    defineWrappedResponseHandler,
    getHeader,
    readBoundedJson,
    setHeader,
  }))
    vi.stubGlobal(name, value);
  const handler = (await import('#server/api/web/feedback.post')).default;
  app.use(createRouter().post(path, handler).handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('未能分配端口');
  url = `http://127.0.0.1:${address.port}${path}`;
});

afterAll(async () => {
  vi.unstubAllGlobals();
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  vi.mocked(findRateLimitOverride).mockReset().mockResolvedValue(null);
  vi.mocked(reserveRateLimit).mockReset().mockResolvedValue(null);
  vi.mocked(submitFeedback).mockReset();
});

it('接受 UTF-8 JSON 和达到字符数上限的正常文本', async () => {
  const content = '🐱'.repeat(1000);
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ content, contact: '中'.repeat(50) }),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ code: 0 });
  expect(reserveRateLimit).toHaveBeenCalledExactlyOnceWith({
    scope: 'feedback',
    sourceKey: '127.0.0.1',
    windowSeconds: 600,
    maxRequests: 3,
  });
  expect(reserveRateLimit).toHaveBeenCalledBefore(vi.mocked(submitFeedback));
  expect(submitFeedback).toHaveBeenCalledExactlyOnceWith(
    { content, contact: '中'.repeat(50) },
    undefined,
  );
});

it('拒绝文件表单且不占用提交额度', async () => {
  const body = new FormData();
  body.set('content', '测试意见内容');
  body.set('file', new Blob(['test']), 'note.txt');
  const response = await fetch(url, { method: 'POST', body });
  expect(response.status).toBe(415);
  expect(await response.json()).toMatchObject({ code: 40015 });
  expect(reserveRateLimit).not.toHaveBeenCalled();
  expect(submitFeedback).not.toHaveBeenCalled();
});

it('拒绝压缩 JSON 且不占用提交额度', async () => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
    body: new Uint8Array(gzipSync(JSON.stringify({ content: '测试意见内容' }))),
  });
  expect(response.status).toBe(415);
  expect(await response.json()).toMatchObject({ code: 40015 });
  expect(submitFeedback).not.toHaveBeenCalled();
});

it('超出提交额度时返回业务码和剩余等待时间', async () => {
  vi.mocked(reserveRateLimit).mockResolvedValue(30);
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: '测试意见内容' }),
  });
  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBe('30');
  expect(await response.json()).toMatchObject({ code: 40013, message: '提交过于频繁，请稍后再试' });
  expect(submitFeedback).not.toHaveBeenCalled();
});

it.each([
  { content: { name: 'note.txt' } },
  { content: '测试意见内容', contact: ['12345'] },
  { content: '测试意见内容', file: 'note.txt' },
])('拒绝非文本字段或额外字段 %#', async (body) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code: 40002 });
  expect(reserveRateLimit).not.toHaveBeenCalled();
  expect(submitFeedback).not.toHaveBeenCalled();
});

it('拒绝过大的 Content-Length，无需读完整个请求', async () => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: '字'.repeat(6000) }),
  });
  expect(response.status).toBe(413);
  expect(await response.json()).toMatchObject({ code: 40014 });
  expect(submitFeedback).not.toHaveBeenCalled();
});

it('分块请求读到上限即拒绝，无需等发送结束', async () => {
  const client = request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' } });
  try {
    const response = new Promise<number | undefined>((resolve, reject) => {
      client.setTimeout(1000, () => reject(new Error('服务端未在传输结束前拒绝请求')));
      client.once('error', reject);
      client.once('response', (incoming) => {
        incoming.resume();
        resolve(incoming.statusCode);
      });
    });
    client.write(' '.repeat(10_000));
    client.write(' '.repeat(10_000));
    await expect(response).resolves.toBe(413);
    expect(submitFeedback).not.toHaveBeenCalled();
  } finally {
    client.destroy();
  }
});

it('Web Request 适配层也会校验和读取正常请求', async () => {
  const response = await toWebHandler(app)(
    new Request(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: '测试意见内容' }),
    }),
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ code: 0 });
  expect(submitFeedback).toHaveBeenCalledOnce();
});

it('缺少请求体的 Web Request 返回参数错误', async () => {
  const response = await toWebHandler(app)(
    new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' } }),
  );
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ code: 40002 });
  expect(submitFeedback).not.toHaveBeenCalled();
});

it('拒绝格式无效的幂等请求 ID，且不占用额度', async () => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'invalid' },
    body: JSON.stringify({ content: '测试意见内容' }),
  });
  expect(response.status).toBe(400);
  expect(reserveRateLimit).not.toHaveBeenCalled();
  expect(submitFeedback).not.toHaveBeenCalled();
});

it('后台规则覆盖反馈限流的部署默认值', async () => {
  vi.mocked(findRateLimitOverride).mockResolvedValue({ windowSeconds: 120, maxRequests: 7 });
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content: '测试意见内容' }),
  });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ code: 0 });
  expect(reserveRateLimit).toHaveBeenCalledWith({
    scope: 'feedback',
    sourceKey: '127.0.0.1',
    windowSeconds: 120,
    maxRequests: 7,
  });
});
