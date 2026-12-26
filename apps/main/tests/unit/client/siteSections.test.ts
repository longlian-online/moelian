import { describe, expect, it } from 'vitest';

import { desktopNavSections, isSiteSectionActive, siteSections } from '~/utils/siteSections';

describe('siteSections 导航分区匹配', () => {
  it('按完整路径或子路径前缀匹配普通分区', () => {
    expect(isSiteSectionActive('/manga', '/manga')).toBe(true);
    expect(isSiteSectionActive('/manga/19', '/manga')).toBe(true);
    expect(isSiteSectionActive('/classify/3', '/classify')).toBe(true);
    expect(isSiteSectionActive('/manga-extra', '/manga')).toBe(false);
    expect(isSiteSectionActive('/novel', '/manga')).toBe(false);
  });

  it('未传 queryTab 选项时，/shelf 在书架与历史子页下均高亮', () => {
    expect(isSiteSectionActive('/shelf', '/shelf')).toBe(true);
    expect(isSiteSectionActive('/shelf', '/shelf', undefined)).toBe(true);
    expect(isSiteSectionActive('/shelf', '/manga')).toBe(false);
  });

  it('传入 queryTab 选项时，区分 /shelf 书架与 /shelf?tab=history 历史', () => {
    expect(isSiteSectionActive('/shelf', '/shelf', { queryTab: undefined })).toBe(true);
    expect(isSiteSectionActive('/shelf', '/shelf', { queryTab: 'shelf' })).toBe(true);
    expect(isSiteSectionActive('/shelf', '/shelf', { queryTab: 'history' })).toBe(false);

    expect(isSiteSectionActive('/shelf', '/shelf?tab=history', { queryTab: 'history' })).toBe(true);
    expect(isSiteSectionActive('/shelf', '/shelf?tab=history', { queryTab: undefined })).toBe(
      false,
    );
    expect(isSiteSectionActive('/manga', '/shelf?tab=history', { queryTab: 'history' })).toBe(
      false,
    );
  });

  it('导出固定分区清单（底栏 4 项、桌面顶栏 5 项）', () => {
    expect(siteSections.map((item) => item.to)).toEqual([
      '/manga',
      '/novel',
      '/classify',
      '/shelf',
    ]);
    expect(desktopNavSections.map((item) => item.to)).toEqual([
      '/manga',
      '/novel',
      '/classify',
      '/shelf',
      '/contact',
    ]);
  });
});
