import { beforeEach, describe, expect, test, vi } from 'vitest';

import * as dao from '#server/repository/work-search';
import { searchRecommendationsForWeb, suggestForWeb } from '#server/service/work-search';

vi.mock('#server/repository/work-search');
beforeEach(() => vi.clearAllMocks());
const rows = [
  { id: 1, title: '小说', author: '作者', content_type: 'Novel', Cover: null },
] satisfies Awaited<ReturnType<typeof dao.suggestForWeb>>;

describe('搜索服务入口', () => {
  test('关键词搜索调用对应查询方法', async () => {
    vi.mocked(dao.suggestForWeb).mockResolvedValue(rows);
    expect(await suggestForWeb('小说')).toBe(rows);
    expect(dao.suggestForWeb).toHaveBeenCalledExactlyOnceWith('小说');
    expect(dao.searchRecommendationsForWeb).not.toHaveBeenCalled();
  });

  test('随机推荐调用对应查询方法，不依赖外部统计服务', async () => {
    vi.mocked(dao.searchRecommendationsForWeb).mockResolvedValue(rows);
    expect(await searchRecommendationsForWeb()).toBe(rows);
    expect(dao.searchRecommendationsForWeb).toHaveBeenCalledExactlyOnceWith();
    expect(dao.suggestForWeb).not.toHaveBeenCalled();
  });

  test('没有匹配结果时返回空数组', async () => {
    vi.mocked(dao.suggestForWeb).mockResolvedValue([]);
    vi.mocked(dao.searchRecommendationsForWeb).mockResolvedValue([]);
    expect(await suggestForWeb('不存在')).toEqual([]);
    expect(await searchRecommendationsForWeb()).toEqual([]);
  });

  test('查询异常传递给统一接口处理', async () => {
    const error = new Error('database unavailable');
    vi.mocked(dao.suggestForWeb).mockRejectedValueOnce(error);
    vi.mocked(dao.searchRecommendationsForWeb).mockRejectedValueOnce(error);
    await expect(suggestForWeb('小说')).rejects.toBe(error);
    await expect(searchRecommendationsForWeb()).rejects.toBe(error);
  });
});
