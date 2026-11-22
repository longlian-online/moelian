import type { H3Event } from 'h3';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import type chapterGetHandler from '~/server/api/admin/chapter/index.get';
import type workGetHandler from '~/server/api/admin/work/index.get';

const mocks = vi.hoisted(() => ({
  admin: vi.fn<(event: H3Event) => Promise<unknown>>(),
  works: vi.fn<(...args: Array<unknown>) => Promise<{ list: Array<unknown>; total: number }>>(),
  chapters: vi.fn<(...args: Array<unknown>) => Promise<{ list: Array<unknown>; total: number }>>(),
  workCounts:
    vi.fn<
      (ids: Array<number>) => Promise<Map<number, { viewCount: number; chapterViewCount: number }>>
    >(),
  chapterCounts: vi.fn<(ids: Array<number>) => Promise<Map<number, number>>>(),
}));
vi.mock('#app/nuxt', () => ({
  useRuntimeConfig: () => ({ storage: { cos: { url: '/storage' } } }),
}));
vi.mock('~/server/service/work', () => ({ listForAdmin: mocks.works }));
vi.mock('~/server/service/chapter', () => ({
  listForAdmin: mocks.chapters,
  productReady: () => true,
}));
vi.mock('~/server/service/analytics', () => ({
  workVisitCounts: mocks.workCounts,
  chapterVisitCounts: mocks.chapterCounts,
}));
vi.mock('~/server/service/resource', () => ({
  getResourceURL: () => '/cover',
}));

let workHandler: typeof workGetHandler;
let chapterHandler: typeof chapterGetHandler;
const request = {} as H3Event;
beforeAll(async () => {
  vi.stubGlobal('defineWrappedResponseHandler', (handler: unknown) => handler);
  vi.stubGlobal('requireUserSession', mocks.admin);
  vi.stubGlobal('getQuery', () => ({ page: 1, limit: 10 }));
  vi.stubGlobal('useRuntimeConfig', () => ({
    storage: { cos: { url: '/storage' } },
  }));
  workHandler = (await import('~/server/api/admin/work/index.get')).default;
  chapterHandler = (await import('~/server/api/admin/chapter/index.get')).default;
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.clearAllMocks();
  mocks.admin.mockResolvedValue(undefined);
  mocks.works.mockResolvedValue({
    list: [
      { id: 1, title: '漫画', workTags: [] },
      { id: 2, title: '小说', workTags: [] },
    ],
    total: 2,
  });
  mocks.chapters.mockResolvedValue({
    list: [
      { id: 11, title: '第一章', work_id: 1 },
      { id: 12, title: '第二章', work_id: 1 },
    ],
    total: 2,
  });
  mocks.workCounts.mockResolvedValue(new Map([[1, { viewCount: 20000, chapterViewCount: 12500 }]]));
  mocks.chapterCounts.mockResolvedValue(new Map([[11, 10000]]));
});

test('项目管理按本页作品批量附加两类累计次数，无事件为零', async () => {
  const result = await workHandler(request);
  expect(mocks.admin).toHaveBeenCalledWith(request);
  expect(mocks.workCounts).toHaveBeenCalledExactlyOnceWith([1, 2]);
  expect(result).toMatchObject({
    total: 2,
    list: [
      { id: 1, viewCount: 20000, chapterViewCount: 12500 },
      { id: 2, viewCount: 0, chapterViewCount: 0 },
    ],
  });
});

test('章节管理按本页章节附加累计次数，无事件为零', async () => {
  const result = await chapterHandler(request);
  expect(mocks.admin).toHaveBeenCalledWith(request);
  expect(mocks.chapterCounts).toHaveBeenCalledExactlyOnceWith([11, 12]);
  expect(result).toMatchObject({
    total: 2,
    list: [
      { id: 11, viewCount: 10000 },
      { id: 12, viewCount: 0 },
    ],
  });
});

test('没有作品或章节时仍返回正常空列表', async () => {
  mocks.works.mockResolvedValue({ list: [], total: 0 });
  mocks.chapters.mockResolvedValue({ list: [], total: 0 });
  expect(await workHandler(request)).toEqual({ list: [], total: 0 });
  expect(await chapterHandler(request)).toEqual({ list: [], total: 0 });
});

test('未登录时，不读取列表或统计', async () => {
  mocks.admin.mockRejectedValue(new Error('无权限'));
  await expect(workHandler(request)).rejects.toThrow('无权限');
  await expect(chapterHandler(request)).rejects.toThrow('无权限');
  expect(mocks.works).not.toHaveBeenCalled();
  expect(mocks.chapters).not.toHaveBeenCalled();
  expect(mocks.workCounts).not.toHaveBeenCalled();
  expect(mocks.chapterCounts).not.toHaveBeenCalled();
});
