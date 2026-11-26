import { afterEach, describe, expect, test, vi } from 'vitest';

import { searchRecommendationsForWeb, suggestForWeb } from '#server/repository/work-search';
import type { ContentType, Prisma } from '~~/generated/prisma/client';

type SearchRow = Awaited<ReturnType<typeof suggestForWeb>>[number];
const book = (id: number, contentType: ContentType = 'Novel'): SearchRow => ({
  id,
  title: `作品${id}`,
  author: '作者',
  content_type: contentType,
  Cover: null,
});
const setup = (ids: Array<number> = []) => {
  const queryRaw = vi
    .fn<(query: Prisma.Sql) => Promise<Array<{ id: number }>>>()
    .mockResolvedValue(ids.map((id) => ({ id })));
  const findMany = vi
    .fn<(args: Prisma.WorkFindManyArgs) => Promise<Array<SearchRow>>>()
    .mockResolvedValue([]);
  vi.stubGlobal('useDB', () => ({ $queryRaw: queryRaw, work: { findMany } }));
  return { queryRaw, findMany };
};
afterEach(() => vi.unstubAllGlobals());

describe('下拉搜索查询', () => {
  test('按书名或作者包含匹配并忽略大小写，只返回已发布未删除作品，最多八条', async () => {
    const { findMany } = setup();
    findMany.mockResolvedValue([book(1)]);
    expect(await suggestForWeb('ALIce')).toEqual([book(1)]);
    expect(findMany).toHaveBeenCalledExactlyOnceWith({
      where: {
        status: 'Enable',
        deleted_at: null,
        OR: [
          { title: { contains: 'ALIce', mode: 'insensitive' } },
          { author: { contains: 'ALIce', mode: 'insensitive' } },
        ],
      },
      select: { id: true, title: true, author: true, content_type: true, Cover: true },
      orderBy: { id: 'desc' },
      take: 8,
    });
  });
});

describe('随机推荐查询', () => {
  test('跨类型随机抽取最多五部公开作品，并恢复随机选取顺序', async () => {
    const { queryRaw, findMany } = setup([9, 2]);
    findMany.mockResolvedValue([book(2), book(9, 'Manga')]);
    expect(await searchRecommendationsForWeb()).toEqual([book(9, 'Manga'), book(2)]);
    const query = queryRaw.mock.calls[0]?.[0];
    expect(query?.text.replaceAll(/\s+/g, ' ').trim()).toBe(
      'SELECT "id" FROM "Work" WHERE "status" = $1::"Status" AND "deleted_at" IS NULL ORDER BY RANDOM() LIMIT $2',
    );
    expect(query?.values).toEqual(['Enable', 5]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: [9, 2] }, status: 'Enable', deleted_at: null },
      }),
    );
  });

  test('没有候选作品时跳过二次查询', async () => {
    const { findMany } = setup();
    expect(await searchRecommendationsForWeb()).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  test('允许五部推荐全部为同一类型且不重复', async () => {
    const { findMany } = setup([5, 4, 3, 2, 1]);
    findMany.mockResolvedValue([1, 2, 3, 4, 5].map((id) => book(id)));
    const rows = await searchRecommendationsForWeb();
    expect(rows.map((row) => row.id)).toEqual([5, 4, 3, 2, 1]);
    expect(new Set(rows.map((row) => row.id)).size).toBe(5);
  });

  test('二次查询期间下架的作品不返回', async () => {
    const { findMany } = setup([1, 2]);
    findMany.mockResolvedValue([book(2)]);
    expect(await searchRecommendationsForWeb()).toEqual([book(2)]);
  });
});
