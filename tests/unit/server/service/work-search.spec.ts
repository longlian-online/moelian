import { beforeEach, describe, expect, test, vi } from 'vitest';

import { listLastChapterByWorkIDs } from '#server/repository/chapter';
import * as dao from '#server/repository/work-search';
import {
  popularWorksForWeb,
  searchRecommendationsForWeb,
  suggestForWeb,
} from '#server/service/work-search';

vi.mock('#server/repository/chapter');
vi.mock('#server/repository/work-search');
beforeEach(() => vi.clearAllMocks());
const rows = [
  { id: 1, title: '小说', author: '作者', group: '九九组', content_type: 'Novel', Cover: null },
] satisfies Awaited<ReturnType<typeof dao.suggestForWeb>>;

describe('搜索服务入口', () => {
  test('关键词搜索调用对应查询方法', async () => {
    vi.mocked(dao.suggestForWeb).mockResolvedValue(rows);
    expect(await suggestForWeb('小说')).toBe(rows);
    expect(dao.suggestForWeb).toHaveBeenCalledExactlyOnceWith('小说');
    expect(dao.searchRecommendationsForWeb).not.toHaveBeenCalled();
  });

  test('热度推荐调用对应查询方法', async () => {
    vi.mocked(dao.searchRecommendationsForWeb).mockResolvedValue(rows);
    expect(await searchRecommendationsForWeb()).toBe(rows);
    expect(dao.searchRecommendationsForWeb).toHaveBeenCalledExactlyOnceWith();
    expect(dao.suggestForWeb).not.toHaveBeenCalled();
  });

  test('大家都在看榜单补充最新章节号与更新时间', async () => {
    const updatedAt = new Date('2026-11-30T10:00:00.000Z');
    const popularRows = [
      {
        id: 1,
        biz_no: 'W1',
        title: '小说',
        type_id: null,
        content_type: 'Novel',
        author: '作者',
        group: '九九组',
        description: '简介',
        status: 'Enable',
        serial_status: 'Serializing',
        length_type: 'Medium',
        created_at: updatedAt,
        updated_at: null,
        deleted_at: null,
        creator_id: null,
        cover_id: null,
        Cover: null,
        workTags: [],
      },
    ] satisfies Awaited<ReturnType<typeof dao.popularWorksForWeb>>;
    vi.mocked(dao.popularWorksForWeb).mockResolvedValue(popularRows);
    vi.mocked(listLastChapterByWorkIDs).mockResolvedValue([
      { work_id: 1, no: 12, created_at: updatedAt },
    ] as Awaited<ReturnType<typeof listLastChapterByWorkIDs>>);

    const result = await popularWorksForWeb({ type: 'Novel', excludeId: 2, limit: 4 });
    expect(dao.popularWorksForWeb).toHaveBeenCalledExactlyOnceWith({
      type: 'Novel',
      excludeId: 2,
      limit: 4,
    });
    expect(listLastChapterByWorkIDs).toHaveBeenCalledExactlyOnceWith([1]);
    expect(result[0]?.lastNo).toBe(12);
    expect(result[0]?.chapterUpdatedAt).toBe(updatedAt);
  });

  test('没有匹配结果时返回空数组且不查章节', async () => {
    vi.mocked(dao.suggestForWeb).mockResolvedValue([]);
    vi.mocked(dao.searchRecommendationsForWeb).mockResolvedValue([]);
    vi.mocked(dao.popularWorksForWeb).mockResolvedValue([]);
    expect(await suggestForWeb('不存在')).toEqual([]);
    expect(await searchRecommendationsForWeb()).toEqual([]);
    expect(await popularWorksForWeb({ type: 'Manga', limit: 4 })).toEqual([]);
    expect(listLastChapterByWorkIDs).not.toHaveBeenCalled();
  });

  test('查询异常传递给统一接口处理', async () => {
    const error = new Error('database unavailable');
    vi.mocked(dao.suggestForWeb).mockRejectedValueOnce(error);
    vi.mocked(dao.searchRecommendationsForWeb).mockRejectedValueOnce(error);
    await expect(suggestForWeb('小说')).rejects.toBe(error);
    await expect(searchRecommendationsForWeb()).rejects.toBe(error);
  });
});
