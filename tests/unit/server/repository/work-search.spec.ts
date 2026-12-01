import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  popularWorksForWeb,
  resetPopularWorksCache,
  searchRecommendationsForWeb,
  suggestForWeb,
} from '#server/repository/work-search';
import type { ContentType, Prisma } from '~~/generated/prisma/client';

interface RankedRow {
  id: number;
  contentType: ContentType;
}

type SearchRow = Awaited<ReturnType<typeof suggestForWeb>>[number];
const book = (id: number, contentType: ContentType = 'Novel'): SearchRow => ({
  id,
  title: `作品${id}`,
  author: '作者',
  group: '汉化组',
  content_type: contentType,
  Cover: null,
});

const ranked = (id: number, contentType: ContentType = 'Novel'): RankedRow => ({
  id,
  contentType,
});

const setup = (items: Array<RankedRow> = []) => {
  const queryRaw = vi
    .fn<(query: Prisma.Sql) => Promise<Array<RankedRow>>>()
    .mockResolvedValue(items);
  const findMany = vi
    .fn<(args: Prisma.WorkFindManyArgs) => Promise<Array<SearchRow>>>()
    .mockResolvedValue([]);
  vi.stubGlobal('useDB', () => ({ $queryRaw: queryRaw, work: { findMany } }));
  return { queryRaw, findMany };
};

afterEach(() => {
  resetPopularWorksCache();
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

describe('热度推荐与内存缓存', () => {
  test('按近 24 小时章节打开与读完次数排序并兜底按最近更新，恢复排序顺序', async () => {
    vi.useFakeTimers();
    const now = new Date('2026-12-01T13:45:00+08:00');
    vi.setSystemTime(now);
    const { queryRaw, findMany } = setup([ranked(9, 'Manga'), ranked(2, 'Novel')]);
    findMany.mockResolvedValue([book(2), book(9, 'Manga')]);

    expect(await searchRecommendationsForWeb()).toEqual([book(9, 'Manga'), book(2)]);
    const query = queryRaw.mock.calls[0]?.[0];
    expect(query?.text).toContain('"AnalyticsEvent"');
    expect(query?.text).toContain("'chapter_view', 'chapter_complete'");
    expect(query?.text).toContain('ORDER BY COALESCE(stats.chapter_views, 0) DESC');
    expect(query?.text).toContain('COALESCE(stats.chapter_completions, 0) DESC');
    expect(query?.text).not.toContain('RANDOM()');
    expect(query?.values).toEqual(
      expect.arrayContaining(['Enable', new Date('2026-11-30T13:45:00+08:00'), now]),
    );
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: [9, 2] }, status: 'Enable', deleted_at: null },
      }),
    );
  });

  test('60 分钟内复用内存缓存，过期后再重新查库', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-01T10:00:00+08:00'));
    const { queryRaw, findMany } = setup([ranked(8, 'Manga'), ranked(3, 'Novel')]);
    findMany.mockImplementation(async () => [book(8, 'Manga'), book(3, 'Novel')]);

    await popularWorksForWeb({ type: 'Manga' });
    await searchRecommendationsForWeb();
    vi.advanceTimersByTime(59 * 60 * 1000);
    await popularWorksForWeb({ type: 'Novel' });
    expect(queryRaw).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(60 * 1000);
    await popularWorksForWeb({ type: 'Manga' });
    expect(queryRaw).toHaveBeenCalledTimes(2);
  });

  test('缓存失效瞬间并发请求共享同一次查库，失败后下次可重试', async () => {
    const blocked = Promise.withResolvers<Array<RankedRow>>();
    const { queryRaw, findMany } = setup();
    queryRaw.mockImplementationOnce(() => blocked.promise);
    findMany.mockResolvedValue([book(1, 'Manga')]);

    const first = popularWorksForWeb({ type: 'Manga' });
    const second = searchRecommendationsForWeb();
    expect(queryRaw).toHaveBeenCalledTimes(1);

    blocked.reject(new Error('DB 暂不可用'));
    await expect(Promise.all([first, second])).rejects.toThrow('DB 暂不可用');

    queryRaw.mockResolvedValueOnce([ranked(1, 'Manga')]);
    expect((await popularWorksForWeb({ type: 'Manga' })).map((item) => item.id)).toEqual([1]);
    expect(queryRaw).toHaveBeenCalledTimes(2);
  });

  test('没有候选作品时跳过二次查询', async () => {
    const { findMany } = setup();
    expect(await searchRecommendationsForWeb()).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();
  });

  test('允许五部推荐全部为同一类型且不重复', async () => {
    const { findMany } = setup([5, 4, 3, 2, 1].map((id) => ranked(id)));
    findMany.mockResolvedValue([1, 2, 3, 4, 5].map((id) => book(id)));
    const rows = await searchRecommendationsForWeb();
    expect(rows.map((row) => row.id)).toEqual([5, 4, 3, 2, 1]);
    expect(new Set(rows.map((row) => row.id)).size).toBe(5);
  });

  test('缓存期内下架的作品在二次查询时被过滤掉', async () => {
    const { findMany } = setup([ranked(1), ranked(2)]);
    findMany.mockResolvedValue([book(2)]);
    expect(await searchRecommendationsForWeb()).toEqual([book(2)]);
  });

  test('大家都在看榜单在内存中按类型筛选、排除当前作品并截断条数', async () => {
    const { findMany } = setup([
      ranked(5, 'Manga'),
      ranked(8, 'Manga'),
      ranked(9, 'Novel'),
      ranked(3, 'Manga'),
      ranked(1, 'Manga'),
    ]);
    findMany.mockResolvedValue([book(3, 'Manga'), book(8, 'Manga')]);
    const rows = await popularWorksForWeb({ type: 'Manga', excludeId: 5, limit: 2 });
    expect(rows.map((row) => row.id)).toEqual([8, 3]);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: { in: [8, 3] }, status: 'Enable', deleted_at: null },
      }),
    );
  });
});
