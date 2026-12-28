import { describe, expect, it } from 'vitest';

import {
  DEFAULT_HOME_MOBILE_TAB,
  HOME_DESKTOP_SECTIONS,
  HOME_MOBILE_TABS,
  resolveActiveElevatorSection,
} from '~/utils/homeSections';
import type { HomeSectionId, HomeSectionMetric } from '~/utils/homeSections';

describe('homeSections 首页模块注册与电梯高亮', () => {
  it('默认导出桌面端与移动端频道清单（移动端默认居中推荐，末位为百合盲盒）', () => {
    expect(DEFAULT_HOME_MOBILE_TAB).toBe('recommend');
    expect(HOME_DESKTOP_SECTIONS.map((item) => item.id)).toEqual([
      'recommend',
      'featured',
      'ranking',
      'timeline',
      'lucky',
    ]);
    expect(HOME_MOBILE_TABS.map((item) => item.id)).toEqual([
      'timeline',
      'featured',
      'recommend',
      'ranking',
      'lucky',
    ]);
    expect(HOME_MOBILE_TABS.at(-1)?.mobileLabel).toBe('百合盲盒');
  });

  it('空列表返回 null', () => {
    expect(
      resolveActiveElevatorSection([], {
        scrollY: 0,
        viewportHeight: 900,
        documentHeight: 2000,
      }),
    ).toBeNull();
  });

  it('按顶部吸附、滚过阈值与触底吸附规则准确切换激活项', () => {
    const firstId = 'featured' as HomeSectionId;
    const secondId: HomeSectionId = 'recommend';
    const lastId: HomeSectionId = 'lucky';

    const metricsTop: Array<HomeSectionMetric> = [
      { id: firstId, top: 80, bottom: 520 },
      { id: secondId, top: 560, bottom: 1400 },
      { id: lastId, top: 1440, bottom: 1780 },
    ];
    expect(
      resolveActiveElevatorSection(metricsTop, {
        scrollY: 12,
        viewportHeight: 900,
        documentHeight: 2200,
      }),
    ).toBe(firstId);

    const metricsMiddle: Array<HomeSectionMetric> = [
      { id: firstId, top: -480, bottom: -40 },
      { id: secondId, top: 120, bottom: 960 },
      { id: lastId, top: 1000, bottom: 1340 },
    ];
    expect(
      resolveActiveElevatorSection(metricsMiddle, {
        scrollY: 560,
        viewportHeight: 900,
        documentHeight: 2200,
      }),
    ).toBe(secondId);

    // 即使末段顶部仍在激活阈值下方，页面滚到底部时也应吸附高亮末段。
    const metricsBottom: Array<HomeSectionMetric> = [
      { id: firstId, top: -1220, bottom: -780 },
      { id: secondId, top: -740, bottom: 100 },
      { id: lastId, top: 420, bottom: 760 },
    ];
    expect(
      resolveActiveElevatorSection(metricsBottom, {
        scrollY: 1300,
        viewportHeight: 900,
        documentHeight: 2200,
      }),
    ).toBe(lastId);
  });
});
