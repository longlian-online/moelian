import { once } from 'node:events';
import { createServer } from 'node:http';

import {
  createApp,
  createRouter,
  defineEventHandler,
  getHeader,
  setHeader,
  toNodeListener,
} from 'h3';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { submitReaderClassification } from '#server/service/reader-classification';
import { CLASSIFICATION_TAG_STALE, REQUEST_ID_CONFLICT } from '#server/types/business_exception';
import { readBoundedJson } from '#server/utils/bounded-json';
import { defineWrappedResponseHandler } from '#server/utils/handler';
import { ErrorMap } from '#shared/errors';

vi.mock('#server/service/reader-classification', () => ({
  submitReaderClassification: vi.fn<typeof submitReaderClassification>(),
}));
vi.mock('#server/lib/winston', () => ({ default: { error: vi.fn<(message: string) => void>() } }));

const path = '/api/web/reader-classification';
const requestId = '0195f2e0-1234-7abc-8def-1234567890ab';
const app = createApp();
const server = createServer(toNodeListener(app));
let url: string;

beforeAll(async () => {
  for (const [name, value] of Object.entries({
    defineEventHandler,
    defineWrappedResponseHandler,
    getHeader,
    readBoundedJson,
    setHeader,
  }))
    vi.stubGlobal(name, value);
  const handler = (await import('#server/api/web/reader-classification.post')).default;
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
  vi.mocked(submitReaderClassification).mockReset();
});

describe('POST /api/web/reader-classification', () => {
  it('正常请求返回 200 和采集场景', async () => {
    vi.mocked(submitReaderClassification).mockResolvedValue({ scene: 'FirstChapter' });
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workId: 1,
        chapterId: 10,
        genreTagIds: [2, 3],
        requestId,
      }),
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ code: 0, data: { scene: 'FirstChapter' } });
  });

  it('空题材列表返回 400', async () => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workId: 1,
        chapterId: 10,
        genreTagIds: [],
        requestId,
      }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: ErrorMap.PARAMS_ERROR.code });
    expect(submitReaderClassification).not.toHaveBeenCalled();
  });

  it('分类失效返回 400 和专用错误码', async () => {
    vi.mocked(submitReaderClassification).mockRejectedValue(new CLASSIFICATION_TAG_STALE());
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workId: 1,
        chapterId: 10,
        genreTagIds: [2, 3],
        requestId,
      }),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: ErrorMap.CLASSIFICATION_TAG_STALE.code });
  });

  it('相同 requestId 不同内容返回 409', async () => {
    vi.mocked(submitReaderClassification).mockRejectedValue(new REQUEST_ID_CONFLICT());
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workId: 1,
        chapterId: 10,
        genreTagIds: [2, 3],
        requestId,
      }),
    });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: ErrorMap.REQUEST_ID_CONFLICT.code });
  });
});
