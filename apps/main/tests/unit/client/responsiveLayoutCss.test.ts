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

const baseNavStyles = componentStyles('components/layout/BaseNav.vue', 'data-v-nav');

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

describe('纯 CSS 响应式布局契约', () => {
  it('小说阅读布局窄屏清零 v-main 内边距且漫画阅读器容器宽度完全由 CSS 控制', () => {
    document.body.innerHTML = `<div class="novel-reader-layout">
      <main id="novel-main" class="v-main"></main>
    </div>
    <div id="manga-single" class="v-container manga-reader-frame"></div>
    <div id="manga-double" class="v-container manga-reader-frame manga-reader-frame--double"></div>`;

    const novelMain = document.getElementById('novel-main');
    const mangaSingle = document.getElementById('manga-single');
    const mangaDouble = document.getElementById('manga-double');
    if (!novelMain || !mangaSingle || !mangaDouble) {
      throw new Error('缺少阅读器布局测试元素');
    }

    setTestViewportWidth(1280);
    const desktopStyle = document.createElement('style');
    desktopStyle.textContent = layoutCss;
    document.head.append(desktopStyle);

    expect(getComputedStyle(novelMain).paddingBottom).toBe('56px');
    expect(getComputedStyle(mangaSingle).width).toBe('50%');
    expect(getComputedStyle(mangaDouble).width).toBe('80%');

    document.head.innerHTML = '';
    setTestViewportWidth(390);
    const mobileStyle = document.createElement('style');
    mobileStyle.textContent = layoutCss;
    document.head.append(mobileStyle);

    expect(getComputedStyle(novelMain).paddingBottom).toBe('0px');
    expect(getComputedStyle(mangaSingle).width).toBe('100%');
    expect(getComputedStyle(mangaDouble).width).toBe('100%');
  });

  it('BaseNav 顶栏高度与搜索页双端工具栏显隐由 CSS 控制，不再由 JS 切换', () => {
    const source = readFileSync(resolve(APP_DIR, 'components/layout/BaseNav.vue'), 'utf8');
    const template = parse(source).descriptor.template?.content ?? '';
    expect(template).not.toContain('v-if="isMobileSearchPage"');
    expect(template).not.toContain(':height="barHeight"');

    document.body.innerHTML = `<header id="bar" class="journal-bar" data-v-nav>
      <div id="bar-content" class="v-toolbar__content">
        <div class="journal-header" data-v-nav>
          <div id="mobile-bar" class="journal-top journal-mobile-search-bar journal-mobile-only" data-v-nav></div>
          <div id="desktop-bar" class="journal-top journal-desktop-only" data-v-nav></div>
        </div>
      </div>
    </header>`;

    const barContent = document.getElementById('bar-content');
    const mobileBar = document.getElementById('mobile-bar');
    const desktopBar = document.getElementById('desktop-bar');
    if (!barContent || !mobileBar || !desktopBar) {
      throw new Error('缺少顶栏响应式测试元素');
    }

    setTestViewportWidth(1280);
    const desktopStyle = document.createElement('style');
    desktopStyle.textContent = baseNavStyles;
    document.head.append(desktopStyle);
    expect(getComputedStyle(mobileBar).display).toBe('none');
    expect(getComputedStyle(desktopBar).display).toBe('flex');

    document.head.innerHTML = '';
    setTestViewportWidth(390);
    const mobileStyle = document.createElement('style');
    mobileStyle.textContent = baseNavStyles;
    document.head.append(mobileStyle);
    expect(getComputedStyle(barContent).height).toBe('56px');
    expect(getComputedStyle(mobileBar).display).toBe('flex');
    expect(getComputedStyle(desktopBar).display).toBe('none');
  });

  it('纯样式场景组件与页面不再引入 useDevice 驱动布局', () => {
    const pureCssFiles = [
      'pages/search.vue',
      'layouts/reader.vue',
      'components/manga/MangaReaderBottomSheet.vue',
      'components/manga/MangaSinglePageReader.vue',
    ];
    const violations = pureCssFiles.filter((relPath) =>
      readFileSync(resolve(APP_DIR, relPath), 'utf8').includes('useDevice'),
    );
    expect(violations).toEqual([]);

    const shelfSource = readFileSync(resolve(APP_DIR, 'pages/shelf.vue'), 'utf8');
    expect(shelfSource).not.toContain('shelf-body--compact');
  });

  it('二次刷新淡出具备进入延迟且退出立即恢复，避免快响应闪烁并防止书架管理按钮瞬态闪灰', () => {
    const style = document.createElement('style');
    style.textContent = layoutCss;
    document.head.append(style);

    document.body.innerHTML = `<div id="idle" class="moelian-refresh-fade"></div>
    <div id="active" class="moelian-refresh-fade moelian-refresh-fade--active"></div>`;

    const idle = document.getElementById('idle');
    const active = document.getElementById('active');
    if (!idle || !active) {
      throw new Error('缺少刷新淡出测试元素');
    }

    expect(getComputedStyle(idle).transitionDelay).toBe('0s');
    expect(getComputedStyle(active).opacity).toBe('0.6');
    expect(getComputedStyle(active).transitionDelay).toBe('150ms');
    expect(layoutCss).toContain('transition-duration: 0ms;');

    const shelfSource = readFileSync(resolve(APP_DIR, 'pages/shelf.vue'), 'utf8');
    expect(shelfSource).toContain(':disabled="manageDisabled"');
    expect(shelfSource).not.toContain(':disabled="bulkDisabled && !editing"');
  });
});
