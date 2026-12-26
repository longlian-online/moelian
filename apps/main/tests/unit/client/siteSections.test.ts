import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';
import { parse } from 'vue/compiler-sfc';

import { desktopNavSections, isSiteSectionActive, siteSections } from '~/utils/siteSections';

const LAYOUT_COMPONENTS_DIR = resolve(import.meta.dirname, '../../../app/components/layout');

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

  it('底栏图标主轮廓均为闭合路径，且动效仅在切换分区时触发', () => {
    for (const section of siteSections) {
      expect(section.iconPaths.outline.length).toBeGreaterThan(0);
      for (const path of section.iconPaths.outline) {
        expect(path.endsWith('Z')).toBe(true);
      }
    }

    const navSource = readFileSync(resolve(LAYOUT_COMPONENTS_DIR, 'SiteSectionNav.vue'), 'utf8');
    const navDescriptor = parse(navSource).descriptor;
    expect(navDescriptor.scriptSetup?.content ?? '').toContain('animatedSectionTo');
    expect(navDescriptor.template?.content ?? '').toContain(
      ':animate="animatedSectionTo === link.to"',
    );

    const iconSource = readFileSync(resolve(LAYOUT_COMPONENTS_DIR, 'SiteSectionIcon.vue'), 'utf8');
    const iconTemplate = parse(iconSource).descriptor.template?.content ?? '';
    expect(iconTemplate).toContain('<clipPath :id="fillClipId">');
    expect(iconTemplate).toContain('section-icon-fill-wave');
  });
});
