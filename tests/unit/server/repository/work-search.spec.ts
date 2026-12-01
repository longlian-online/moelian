import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  popularWorksForWeb,
  searchRecommendationsForWeb,
  suggestForWeb,
} from '#server/repository/work-search';
import type { ContentType, Prisma } from '~~/generated/prisma/client';

// 确认参数用于半开窗口，窗口时间值另行断言。
const periodWindow =
  /m\."period_start" >= \$\d+::timestamptz\s+AND m\."period_start" < \$\d+::timestamptz/;

type SearchRow = Awaited<ReturnType<typeof suggestForWeb>>[number];
const book = (id: number, contentType: ContentType = 'Novel'): SearchRow => ({
  id,
  title: `作品${id}`,
  author: '作者',
  group: '汉化组',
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
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('下拉搜索查询', () => {
  test('按书名、作者或汉化组包含匹配并忽略大小写，只返回已发布未删除作品，最多八条', async () => {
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
          { group: { contains: 'ALIce', mode: 'insensitive' } },
        ],
      },
      select: {
        id: true,
        title: true,
        author: true,
        group: true,
        content_type: true,
        Cover: true,
      },
      orderBy: { id: 'desc' },
      take: 8,
    });
  });
});

describe('热度推荐查询', () => {
  test('按章节访问和读完次数排序并兜底按最近更新，恢复排序顺序', async () => {
    const { queryRaw, findMany } = setup([9, 2]);
    findMany.mockResolvedValue([book(2), book(9, 'Manga')]);
    expect(await searchRecommendationsForWeb()).toEqual([book(9, 'Manga'), book(2)]);
    const query = queryRaw.mock.calls[0]?.[0];
    expect(query?.text).toContain('"WorkMetricBucket"');
    expect(query?.text).not.toContain('"AnalyticsEvent"');
    expect(query?.text).toContain(
      'ORDER BY COALESCE(stats.chapter_views, 0) DESC, COALESCE(stats.chapter_completions, 0) DESC',
    );
    expect(query?.text).not.toContain('RANDOM()');
    expect(query?.values).toContain('Enable');
    expect(query?.values.at(-1)).toBe(5);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: [9, 2] }, status: 'Enable', deleted_at: null },
      }),
    );
  });

  test.each([
    ['2026-12-01T00:04:59+08:00', '2026-11-29T23:00:00+08:00', '2026-11-30T23:00:00+08:00'],
    ['2026-12-01T00:05:00+08:00', '2026-11-30T00:00:00+08:00', '2026-12-01T00:00:00+08:00'],
    ['2026-12-01T13:45:30+08:00', '2026-11-30T13:00:00+08:00', '2026-12-01T13:00:00+08:00'],
  ])('榜单和联想推荐按 %s 读取最近 24 个整小时', async (now, start, end) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(now));
    const { queryRaw } = setup();
    await popularWorksForWeb({ type: 'Manga' });
    await searchRecommendationsForWeb();

    expect(queryRaw).toHaveBeenCalledTimes(2);
    for (const [query] of queryRaw.mock.calls) {
      expect(query.text).toMatch(periodWindow);
      expect(query.values).toEqual(
        expect.arrayContaining([new Date(start).toISOString(), new Date(end).toISOString()]),
      );
    }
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

  test('大家都在看榜单支持按类型筛选、排除当前作品并按热度顺序返回', async () => {
    const { queryRaw, findMany } = setup([8, 3]);
    findMany.mockResolvedValue([book(3, 'Manga'), book(8, 'Manga')]);
    const rows = await popularWorksForWeb({ type: 'Manga', excludeId: 5, limit: 4 });
    expect(rows.map((row) => row.id)).toEqual([8, 3]);
    const query = queryRaw.mock.calls[0]?.[0];
    expect(query?.text).toContain('w."content_type" =');
    expect(query?.text).toContain('w."id" <>');
    expect(query?.values).toContain('Manga');
    expect(query?.values).toContain(5);
    expect(query?.values.at(-1)).toBe(4);
  });
});
