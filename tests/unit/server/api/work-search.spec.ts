import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';

import { createEvent } from 'h3';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { searchRecommendationsForWeb, suggestForWeb } from '#server/service/work-search';
import { defineWrappedResponseHandler } from '#server/utils/handler';

vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => ({ storage: { cos: { url: 'https://cdn.example' } } }),
}));
vi.mock('#server/service/work-search', () => ({
  suggestForWeb: vi.fn<typeof suggestForWeb>(),
  searchRecommendationsForWeb: vi.fn<typeof searchRecommendationsForWeb>(),
}));
vi.mock('#server/service/cos', () => ({
  getPresignedReadUrl: ({ key }: { key: string }) => `https://signed.example/${key}`,
}));
vi.mock('#server/lib/winston', () => ({
  default: { error: vi.fn<(...args: Array<unknown>) => void>() },
}));
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('defineEventHandler', (handler: unknown) => handler);
  vi.stubGlobal('defineWrappedResponseHandler', defineWrappedResponseHandler);
  vi.stubGlobal('getQuery', () => ({ key: ' Alice ' }));
});
afterEach(() => vi.unstubAllGlobals());
const request = async (kind: 'suggest' | 'random' = 'suggest') => {
  const handler =
    kind === 'suggest'
      ? (await import('#server/api/web/work/suggest.get')).default
      : (await import('#server/api/web/work/search-recommendations.get')).default;
  const incoming = new IncomingMessage(new Socket());
  return handler(createEvent(incoming, new ServerResponse(incoming)));
};
const rows = [
  { id: 1, title: '小说', author: '作者', content_type: 'Novel', Cover: null },
  {
    id: 2,
    title: '漫画',
    author: '作者',
    content_type: 'Manga',
    Cover: {
      id: 3,
      key: 'Cover/book.jpg',
      name: 'book',
      ext: 'jpg',
      size: 100,
      type: 'Cover',
      status: 'Enable',
      created_at: new Date(),
      updated_at: new Date(),
      cleanup_claimed_at: null,
    },
  },
] satisfies Awaited<ReturnType<typeof suggestForWeb>>;
const data = [
  {
    id: 1,
    title: '小说',
    author: '作者',
    type: 'Novel',
    coverUrl: 'https://cdn.example/Default/Cover',
  },
  {
    id: 2,
    title: '漫画',
    author: '作者',
    type: 'Manga',
    coverUrl: 'https://signed.example/Cover/book.jpg',
  },
];

describe('搜索下拉接口', () => {
  test('关键词去除首尾空白，返回精简字段并沿用封面规则', async () => {
    vi.mocked(suggestForWeb).mockResolvedValue(rows);
    expect(await request()).toEqual({ code: 0, message: 'OK', data });
    expect(suggestForWeb).toHaveBeenCalledExactlyOnceWith('Alice');
  });

  test('随机推荐不需要关键词，返回相同的展示字段', async () => {
    vi.mocked(searchRecommendationsForWeb).mockResolvedValue(rows);
    expect(await request('random')).toEqual({ code: 0, message: 'OK', data });
    expect(searchRecommendationsForWeb).toHaveBeenCalledExactlyOnceWith();
  });

  test.each(['', '   ', 'a'.repeat(101), null])('拒绝无效关键词：%s', async (key) => {
    vi.stubGlobal('getQuery', () => ({ key }));
    expect(await request()).toMatchObject({ code: 1 });
    expect(suggestForWeb).not.toHaveBeenCalled();
  });

  test('空结果保持统一响应结构', async () => {
    vi.mocked(suggestForWeb).mockResolvedValue([]);
    vi.mocked(searchRecommendationsForWeb).mockResolvedValue([]);
    expect(await request()).toEqual({ code: 0, message: 'OK', data: [] });
    expect(await request('random')).toEqual({ code: 0, message: 'OK', data: [] });
  });

  test('数据库异常由统一接口处理，不返回内部错误信息', async () => {
    vi.mocked(suggestForWeb).mockRejectedValueOnce(new Error('internal details'));
    expect(await request()).toEqual({ code: 50000, message: '系统内部异常' });
  });
});
