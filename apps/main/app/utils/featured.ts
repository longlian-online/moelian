import { TagKind } from '@moelian/contracts/common';
import type { PublicFeaturedItem } from '@moelian/contracts/public';

import { resolveChapterReadPath } from './workRoutes';

export const FEATURED_END_NOTICE = '今天的精选就到这里啦，明天记得再来看哦';
export const FEATURED_MOBILE_DOT_LIMIT = 8;
export const FEATURED_QUOTE_ICON_VIEW_BOX = '0 0 24 18';
export const FEATURED_QUOTE_ICON_PATH =
  'M9.6 1.2C4.7 3.1 1.8 6.8 1.8 11.4c0 3.2 2.1 5.4 4.8 5.4 2.5 0 4.3-1.9 4.3-4.3 0-2.3-1.6-4-3.8-4.2.5-2.1 1.9-3.9 4.1-5.1L9.6 1.2Zm11.8 0c-4.9 1.9-7.8 5.6-7.8 10.2 0 3.2 2.1 5.4 4.8 5.4 2.5 0 4.3-1.9 4.3-4.3 0-2.3-1.6-4-3.8-4.2.5-2.1 1.9-3.9 4.1-5.1l-1.6-2Z';

export interface FeaturedCardTheme {
  readonly panelBg: string;
  readonly panelRgb: string;
  readonly badgeBg: string;
}

const DEFAULT_FEATURED_CARD_THEME: FeaturedCardTheme = {
  panelBg: '#8a6f5e',
  panelRgb: '138 111 94',
  badgeBg: '#d84d70',
};

const FEATURED_CARD_THEMES: ReadonlyArray<FeaturedCardTheme> = [
  DEFAULT_FEATURED_CARD_THEME,
  { panelBg: '#7f7865', panelRgb: '127 120 101', badgeBg: '#536b48' },
  { panelBg: '#a36f67', panelRgb: '163 111 103', badgeBg: '#996866' },
  { panelBg: '#6d7768', panelRgb: '109 119 104', badgeBg: '#6f7050' },
  { panelBg: '#8c6954', panelRgb: '140 105 84', badgeBg: '#d97d42' },
];

export type FeaturedSlotOffset = -2 | -1 | 0 | 1 | 2 | null;

export const resolveFeaturedCardTheme = (index: number): FeaturedCardTheme => {
  const safeIndex =
    ((index % FEATURED_CARD_THEMES.length) + FEATURED_CARD_THEMES.length) %
    FEATURED_CARD_THEMES.length;
  return FEATURED_CARD_THEMES[safeIndex] ?? DEFAULT_FEATURED_CARD_THEME;
};

/**
 * 计算桌面端扇形轮播各卡片相对激活项的有符号槽位偏移（-2..+2），超出可见槽位返回 null。
 * 适配任意动态条数：1 条居中，2 条展示中+右，3–4 条展示 3 槽，5 条及以上展示完整 5 槽循环。
 */
export const resolveFeaturedSlotOffset = (
  index: number,
  activeIndex: number,
  total: number,
): FeaturedSlotOffset => {
  if (total <= 0 || index < 0 || index >= total) return null;
  const safeActive = ((activeIndex % total) + total) % total;
  if (total === 1) return index === 0 ? 0 : null;
  if (total === 2) return index === safeActive ? 0 : 1;

  const diff = (index - safeActive + total) % total;
  if (diff === 0) return 0;
  if (diff === 1) return 1;
  if (diff === total - 1) return -1;
  if (total >= 5) {
    if (diff === 2) return 2;
    if (diff === total - 2) return -2;
  }
  return null;
};

/** 点击精选卡片直接进入第 1 话 / 第 1 章阅读；极端情况下无已发布章节时回退至作品详情页。 */
export const resolveFeaturedReadPath = (
  item: Pick<PublicFeaturedItem, 'work' | 'firstChapterId'>,
): string => resolveChapterReadPath(item.work.contentType, item.firstChapterId, item.work.id);

export const resolveFeaturedPrimaryTag = (
  item: Pick<PublicFeaturedItem, 'work'>,
): string | null => {
  const genreTag = item.work.tags.find((tag) => tag.kind === TagKind.Genre);
  return genreTag?.name ?? item.work.tags[0]?.name ?? null;
};

const CURATOR_GRAPHEME_SEGMENTER = new Intl.Segmenter('zh-CN', { granularity: 'grapheme' });

export const resolveFeaturedCuratorInitial = (nickname: string): string => {
  const trimmed = nickname.trim();
  if (trimmed.length === 0) return '橘';
  const first = CURATOR_GRAPHEME_SEGMENTER.segment(trimmed)[Symbol.iterator]().next();
  return first.done ? '橘' : first.value.segment;
};
