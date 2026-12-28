export type HomeSectionId = 'recommend' | 'featured' | 'ranking' | 'timeline' | 'lucky';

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
    id: 'recommend',
    anchorId: 'home-recommend',
    label: '推荐',
    mobileLabel: '推荐',
  },
  {
    id: 'featured',
    anchorId: 'home-featured',
    label: '精选',
    mobileLabel: '精选',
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
    label: '时间线',
    mobileLabel: '时间线',
  },
  {
    id: 'lucky',
    anchorId: 'home-lucky',
    label: '百合盲盒',
    mobileLabel: '百合盲盒',
  },
];

export const HOME_MOBILE_TABS: ReadonlyArray<HomeSectionDefinition> = [
  {
    id: 'timeline',
    anchorId: 'home-timeline',
    label: '时间线',
    mobileLabel: '时间线',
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
    label: '百合盲盒',
    mobileLabel: '百合盲盒',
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
