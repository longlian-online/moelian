// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { compileStyle, parse } from 'vue/compiler-sfc';

const APP_DIR = resolve(import.meta.dirname, '../../../app');
const layoutCss = readFileSync(resolve(APP_DIR, 'assets/css/layout.css'), 'utf8');

const componentStyles = (relPath: string, id: string) => {
  const source = readFileSync(resolve(APP_DIR, relPath), 'utf8');
  return parse(source)
    .descriptor.styles.map(
      (style) => compileStyle({ source: style.content, filename: relPath, id, scoped: true }).code,
    )
    .join('\n');
};

const elevatorStyles = componentStyles('components/home/HomeSectionElevator.vue', 'data-v-elev');
const mobileTabsStyles = componentStyles(
  'components/home/HomeMobileTabs.vue',
  'data-v-mobile-tabs',
);
const homePageStyles = componentStyles('pages/index.vue', 'data-v-home');

const injectAll = () => {
  for (const css of [layoutCss, elevatorStyles, mobileTabsStyles, homePageStyles]) {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
  }
};

const setTestViewportWidth = (width: number) => {
  const happyWindow = window as unknown as {
    happyDOM?: { setViewport: (viewport: { width: number; height?: number }) => void };
  };
  happyWindow.happyDOM?.setViewport({ width, height: 844 });
};

afterEach(() => {
  setTestViewportWidth(1024);
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

describe('首页双端壳层纯 CSS 响应式契约', () => {
  it('桌面端显示右侧电梯并纵向堆叠全部区块，移动端切换为二级 Tab 横向轮播轨道与反向互斥', () => {
    document.body.innerHTML = `<div class="site-page-layout home-layout site-page-layout--hide-desktop-back-to-top">
      <div id="mobile-tabs" class="home-mobile-tabs-host" data-v-mobile-tabs></div>
      <div id="pager-track" class="home-page__container" data-v-home>
        <section id="inactive-section" class="home-section home-section--mobile-inactive" data-v-home></section>
      </div>
      <aside id="elevator" class="home-elevator" data-v-elev></aside>
      <button id="back-top" class="back-to-top"></button>
      <footer id="site-footer" class="site-footer"></footer>
    </div>`;

    const mobileTabs = document.getElementById('mobile-tabs');
    const pagerTrack = document.getElementById('pager-track');
    const inactiveSection = document.getElementById('inactive-section');
    const elevator = document.getElementById('elevator');
    const backTop = document.getElementById('back-top');
    const siteFooter = document.getElementById('site-footer');
    if (!mobileTabs || !pagerTrack || !inactiveSection || !elevator || !backTop || !siteFooter) {
      throw new Error('缺少首页双端壳层测试元素');
    }

    setTestViewportWidth(1280);
    injectAll();
    expect(getComputedStyle(mobileTabs).display).toBe('none');
    expect(getComputedStyle(elevator).display).not.toBe('none');
    expect(getComputedStyle(pagerTrack).flexDirection).toBe('column');
    expect(getComputedStyle(inactiveSection).position).not.toBe('sticky');
    expect(getComputedStyle(backTop).display).toBe('none');
    expect(getComputedStyle(siteFooter).display).not.toBe('none');

    document.head.innerHTML = '';
    setTestViewportWidth(390);
    injectAll();
    expect(getComputedStyle(mobileTabs).display).toBe('block');
    expect(getComputedStyle(elevator).display).toBe('none');
    expect(getComputedStyle(pagerTrack).flexDirection).toBe('row');
    expect(getComputedStyle(inactiveSection).height).toBe('0px');
    expect(getComputedStyle(inactiveSection).overflow).toBe('hidden');
    pagerTrack.classList.add('is-swiping');
    expect(getComputedStyle(inactiveSection).position).toBe('sticky');
    expect(getComputedStyle(backTop).display).not.toBe('none');
    expect(getComputedStyle(siteFooter).display).not.toBe('none');
  });
});
