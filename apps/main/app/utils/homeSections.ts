import { ContentType } from '@moelian/contracts/common';

export type HomeSectionId = 'recommend' | 'featured' | 'ranking' | 'timeline' | 'lucky';

export type HomeContentScope = 'all' | 'manga' | 'novel';

export interface HomeContentScopeOption {
  readonly value: HomeContentScope;
  readonly label: string;
  readonly shortLabel: string;
}

export const HOME_CONTENT_SCOPE_OPTIONS: ReadonlyArray<HomeContentScopeOption> = [
  { value: 'all', label: '全部作品', shortLabel: '全部' },
  { value: 'manga', label: '只看漫画', shortLabel: '漫画' },
  { value: 'novel', label: '只看小说', shortLabel: '小说' },
];

export const resolveHomeContentType = (scope: HomeContentScope): ContentType | undefined => {
  if (scope === 'manga') return ContentType.Manga;
  if (scope === 'novel') return ContentType.Novel;
  return undefined;
};

export const resolveHomeContentScopeShortLabel = (scope: HomeContentScope): string =>
  HOME_CONTENT_SCOPE_OPTIONS.find((option) => option.value === scope)?.shortLabel ?? '全部';

export interface HomeSectionDefinition {
  id: HomeSectionId;
  anchorId: string;
  label: string;
  mobileLabel: string;
}

export interface HomeSectionMetric {
  id: HomeSectionId;
  top: number;
  bottom: number;
}

export interface ResolveActiveElevatorOptions {
  scrollY: number;
  viewportHeight: number;
  documentHeight: number;
  activationOffset?: number;
}

const DEFAULT_ACTIVATION_OFFSET = 160;
const TOP_SNAP_THRESHOLD = 40;
const BOTTOM_SNAP_THRESHOLD = 24;

export const HOME_DESKTOP_SECTIONS: ReadonlyArray<HomeSectionDefinition> = [
  {
    id: 'featured',
    anchorId: 'home-featured',
    label: '精选',
    mobileLabel: '精选',
  },
  {
    id: 'recommend',
    anchorId: 'home-recommend',
    label: '推荐',
    mobileLabel: '推荐',
  },
  {
    id: 'ranking',
    anchorId: 'home-ranking',
    label: '热榜',
    mobileLabel: '热榜',
  },
  {
    id: 'timeline',
    anchorId: 'home-timeline',
    label: '更新',
    mobileLabel: '更新',
  },
  {
    id: 'lucky',
    anchorId: 'home-lucky',
    label: '盲盒',
    mobileLabel: '盲盒',
  },
];

export const HOME_MOBILE_TABS: ReadonlyArray<HomeSectionDefinition> = [
  {
    id: 'timeline',
    anchorId: 'home-timeline',
    label: '更新',
    mobileLabel: '更新',
  },
  {
    id: 'featured',
    anchorId: 'home-featured',
    label: '精选',
    mobileLabel: '精选',
  },
  {
    id: 'recommend',
    anchorId: 'home-recommend',
    label: '推荐',
    mobileLabel: '推荐',
  },
  {
    id: 'ranking',
    anchorId: 'home-ranking',
    label: '热榜',
    mobileLabel: '热榜',
  },
  {
    id: 'lucky',
    anchorId: 'home-lucky',
    label: '盲盒',
    mobileLabel: '盲盒',
  },
];

export const DEFAULT_HOME_MOBILE_TAB: HomeSectionId = 'recommend';

/** 根据视口滚动位置与各区块边界计算桌面端右侧电梯菜单当前高亮项。 */
export const resolveActiveElevatorSection = (
  metrics: ReadonlyArray<HomeSectionMetric>,
  options: ResolveActiveElevatorOptions,
): HomeSectionId | null => {
  const first = metrics[0];
  const last = metrics.at(-1);
  if (!first || !last) return null;

  if (options.scrollY <= TOP_SNAP_THRESHOLD) {
    return first.id;
  }

  if (
    options.documentHeight > 0 &&
    options.scrollY + options.viewportHeight >= options.documentHeight - BOTTOM_SNAP_THRESHOLD
  ) {
    return last.id;
  }

  const threshold = options.activationOffset ?? DEFAULT_ACTIVATION_OFFSET;
  let active = first.id;
  for (const item of metrics) {
    if (item.top <= threshold) {
      active = item.id;
    } else {
      break;
    }
  }
  return active;
};
