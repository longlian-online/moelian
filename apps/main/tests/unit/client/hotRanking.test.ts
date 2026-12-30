import { describe, expect, it } from 'vitest';

import { ContentType, LengthType, SerialStatus } from '@moelian/contracts/common';
import type { PublicWorkRankingItem } from '@moelian/contracts/public';
import {
  buildHotRankingCacheKey,
  buildHotRankingGridItems,
  buildHotRankingPodiumSlots,
  formatRankingHeatScore,
  HOT_RANKING_RULE_TEXT,
} from '~/lib/home/hotRanking';
import { resolveHomeContentType } from '~/utils/homeSections';
import { resolveWorkDetailPath } from '~/utils/workRoutes';

const createRankingItem = (
  rank: number,
  contentType: ContentType = ContentType.Manga,
): PublicWorkRankingItem => ({
  rank,
  heatScore: 10_000 - rank * 500,
  work: {
    id: rank * 10,
    title: `测试作品 ${rank}`,
    coverUrl: null,
    author: '作者',
    group: null,
    contentType,
    lengthType: LengthType.Short,
    serialStatus: SerialStatus.Serializing,
    description: '',
    tags: [],
    publishedChapterCount: 3,
    lastChapterSortOrder: 3,
    lastChapterPublishedAt: '2026-12-28T10:00:00.000Z',
  },
});

describe('hotRanking 热度排行榜工具函数', () => {
  it('按 < 10000 整数、>= 10000 万热度四舍五入一位小数格式化热度值', () => {
    expect(formatRankingHeatScore(0)).toBe('0 热度');
    expect(formatRankingHeatScore(980)).toBe('980 热度');
    expect(formatRankingHeatScore(6900)).toBe('6900 热度');
    expect(formatRankingHeatScore(9999)).toBe('9999 热度');
    expect(formatRankingHeatScore(10_000)).toBe('1.0万 热度');
    expect(formatRankingHeatScore(10_449)).toBe('1.0万 热度');
    expect(formatRankingHeatScore(10_500)).toBe('1.1万 热度');
    expect(formatRankingHeatScore(10_550)).toBe('1.1万 热度');
    expect(formatRankingHeatScore(46_000)).toBe('4.6万 热度');
    expect(formatRankingHeatScore(-12)).toBe('0 热度');
    expect(formatRankingHeatScore(Number.NaN)).toBe('0 热度');
  });

  it('按左 2 / 中 1 / 右 3 组装领奖台槽位，并截取 TOP 4–9 网格', () => {
    expect(buildHotRankingPodiumSlots([])).toEqual([]);

    const one = [createRankingItem(1)];
    expect(
      buildHotRankingPodiumSlots(one).map((slot) => [slot.tier, slot.item?.rank ?? null]),
    ).toEqual([
      [2, null],
      [1, 1],
      [3, null],
    ]);

    const nine = Array.from({ length: 12 }, (_, index) => createRankingItem(index + 1));
    expect(buildHotRankingPodiumSlots(nine).map((slot) => [slot.tier, slot.item?.rank])).toEqual([
      [2, 2],
      [1, 1],
      [3, 3],
    ]);
    expect(buildHotRankingGridItems(nine).map((item) => item.rank)).toEqual([4, 5, 6, 7, 8, 9]);
  });

  it('准确解析分类筛选、缓存键与作品详情路由', () => {
    expect(resolveHomeContentType('all')).toBeUndefined();
    expect(resolveHomeContentType('manga')).toBe(ContentType.Manga);
    expect(resolveHomeContentType('novel')).toBe(ContentType.Novel);
    expect(buildHotRankingCacheKey('week', 'manga')).toBe('week:manga');

    expect(resolveWorkDetailPath(createRankingItem(1, ContentType.Manga).work)).toBe('/manga/10');
    expect(resolveWorkDetailPath(createRankingItem(2, ContentType.Novel).work)).toBe('/novel/20');
    expect(HOT_RANKING_RULE_TEXT).toBe(
      '热度按昨日 / 近 7 日 / 近 30 日阅读、收藏与分享综合统计，每日更新',
    );
  });
});
