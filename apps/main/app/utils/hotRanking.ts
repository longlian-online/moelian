import { ContentType } from '@moelian/contracts/common';
import type { PublicWorkRankingItem, PublicWorkRankingPeriod } from '@moelian/contracts/public';

export const HOT_RANKING_LIMIT = 9;
export const HOT_RANKING_RULE_TEXT = '热度按自然日/自然周/自然月按小时维度更新';

export type HotRankingTypeFilter = 'all' | 'manga' | 'novel';

export interface HotRankingTypeOption {
  readonly value: HotRankingTypeFilter;
  readonly label: string;
  readonly contentType: ContentType | undefined;
}

export interface HotRankingPeriodOption {
  readonly value: PublicWorkRankingPeriod;
  readonly label: string;
}

export interface HotRankingPodiumSlot {
  readonly tier: 1 | 2 | 3;
  readonly item: PublicWorkRankingItem | null;
}

export const HOT_RANKING_TYPE_OPTIONS: ReadonlyArray<HotRankingTypeOption> = [
  { value: 'all', label: '全部', contentType: undefined },
  { value: 'manga', label: '漫画', contentType: ContentType.Manga },
  { value: 'novel', label: '小说', contentType: ContentType.Novel },
];

export const HOT_RANKING_PERIOD_OPTIONS: ReadonlyArray<HotRankingPeriodOption> = [
  { value: 'day', label: '日榜' },
  { value: 'week', label: '周榜' },
  { value: 'month', label: '月榜' },
];

export const resolveHotRankingContentType = (
  filter: HotRankingTypeFilter,
): ContentType | undefined => {
  if (filter === 'manga') return ContentType.Manga;
  if (filter === 'novel') return ContentType.Novel;
  return undefined;
};

export const buildHotRankingCacheKey = (
  period: PublicWorkRankingPeriod,
  filter: HotRankingTypeFilter,
): string => `${period}:${filter}`;

/** 格式化排行榜热度值：< 10000 展示整数（如 6900 热度）；>= 10000 按万四舍五入保留一位小数（如 1.1万 热度）。 */
export const formatRankingHeatScore = (score: number): string => {
  const safeScore = Number.isFinite(score) ? Math.max(0, Math.round(score)) : 0;
  if (safeScore < 10_000) {
    return `${safeScore} 热度`;
  }
  const roundedTenths = Math.round(safeScore / 1000);
  return `${(roundedTenths / 10).toFixed(1)}万 热度`;
};

/** 将 TOP 1–3 按领奖台视觉顺位（左 2 / 中 1 / 右 3）排布，空位返回 null 以保持第 1 名居中凸起。 */
export const buildHotRankingPodiumSlots = (
  items: ReadonlyArray<PublicWorkRankingItem>,
): ReadonlyArray<HotRankingPodiumSlot> => {
  if (items.length === 0) return [];
  return [
    { tier: 2, item: items[1] ?? null },
    { tier: 1, item: items[0] ?? null },
    { tier: 3, item: items[2] ?? null },
  ];
};

export const buildHotRankingGridItems = (
  items: ReadonlyArray<PublicWorkRankingItem>,
): ReadonlyArray<PublicWorkRankingItem> => items.slice(3, HOT_RANKING_LIMIT);

export const resolveHotRankingWorkPath = (item: Pick<PublicWorkRankingItem, 'work'>): string => {
  const segment = item.work.contentType === ContentType.Novel ? 'novel' : 'manga';
  return `/${segment}/${item.work.id}`;
};
