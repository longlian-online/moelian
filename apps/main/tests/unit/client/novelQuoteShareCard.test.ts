// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { createPinia, setActivePinia } from 'pinia';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp, h } from 'vue';
import type { Component } from 'vue';
import { compileStyle, parse } from 'vue/compiler-sfc';
import { createVuetify } from 'vuetify';
import { VBtn } from 'vuetify/components';

import NovelQuoteShareCard from '~/components/novel/NovelQuoteShareCard.vue';

const MAIN_APP_DIR = resolve(import.meta.dirname, '../../../app');
const RESET_CSS_PATH = resolve(MAIN_APP_DIR, 'assets/css/reset.css');
const QUOTE_CARD_PATH = resolve(MAIN_APP_DIR, 'components/novel/NovelQuoteShareCard.vue');

const THEME_ON_DARK_RE = /\.v-theme-on-dark\s*\{\s*color:\s*rgb\(var\(--v-theme-on-dark\)\);/;
const THEME_ON_LIGHT_RE = /\.v-theme-on-light\s*\{\s*color:\s*rgb\(var\(--v-theme-on-light\)\);/;
const CLOSE_BTN_RE = /<VBtn[\s\S]*?aria-label="关闭分享海报"[\s\S]*?(?:\/>|<\/VBtn>)/;
const BTN_SIZE_RE = /size="(\d+)"/;

const parseQuoteCard = () => parse(readFileSync(QUOTE_CARD_PATH, 'utf8')).descriptor;

const compileQuoteCardStyles = (id: string) =>
  parseQuoteCard()
    .styles.map(
      (style) =>
        compileStyle({
          source: style.content,
          filename: 'NovelQuoteShareCard.vue',
          id,
          scoped: true,
        }).code,
    )
    .join('\n');

let mountedApp: ReturnType<typeof createApp> | null = null;

afterEach(() => {
  mountedApp?.unmount();
  mountedApp = null;
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

describe('小说选段分享弹窗样式与前景色回归', () => {
  it('补齐 Vuetify 4 拆分样式缺失的 v-theme-on-dark/light 规则，确保自定义色按钮使用白色前景', () => {
    const resetCss = readFileSync(RESET_CSS_PATH, 'utf8');
    expect(resetCss).toContain('@layer vuetify-utilities.theme-base');
    expect(resetCss).toMatch(THEME_ON_DARK_RE);
    expect(resetCss).toMatch(THEME_ON_LIGHT_RE);

    const host = document.createElement('div');
    document.body.append(host);
    mountedApp = createApp({
      render: () => h(VBtn, { color: '#a77770' }, () => '保存海报'),
    });
    mountedApp.use(createVuetify());
    mountedApp.mount(host);

    const button = host.querySelector('button');
    expect(button?.classList.contains('v-theme-on-dark')).toBe(true);
  });

  it('预览容器与海报图片不叠加会裁切画布圆角描边的 CSS border-radius', () => {
    const style = document.createElement('style');
    style.textContent = compileQuoteCardStyles('data-v-novel-quote');
    document.head.append(style);

    document.body.innerHTML = `<div class="novel-quote-share-card" data-v-novel-quote>
      <div class="novel-quote-share-card__preview" data-v-novel-quote>
        <img class="novel-quote-share-card__image" data-v-novel-quote alt="poster" />
      </div>
    </div>`;

    const preview = document.querySelector('.novel-quote-share-card__preview');
    const image = document.querySelector('.novel-quote-share-card__image');
    if (!preview || !image) {
      throw new Error('缺少选段分享弹窗预览节点');
    }

    const previewRadius = getComputedStyle(preview).borderRadius;
    const imageStyle = getComputedStyle(image);
    expect(previewRadius === '' || previewRadius === '0px').toBe(true);
    expect(imageStyle.borderRadius === '' || imageStyle.borderRadius === '0px').toBe(true);
    expect(imageStyle.boxShadow === '' || imageStyle.boxShadow === 'none').toBe(true);
  });

  it('顶部关闭按钮采用克制尺寸与 18px 图标，避免相对标题过大', () => {
    const template = parseQuoteCard().template?.content ?? '';
    const closeBtnMatch = template.match(CLOSE_BTN_RE);
    expect(closeBtnMatch).not.toBeNull();

    const closeBtnMarkup = closeBtnMatch?.[0] ?? '';
    const sizeMatch = closeBtnMarkup.match(BTN_SIZE_RE);
    expect(sizeMatch).not.toBeNull();
    expect(Number(sizeMatch?.[1])).toBeLessThanOrEqual(36);
    expect(closeBtnMarkup).toContain('<VIcon');
    expect(closeBtnMarkup).toContain('icon="mdi:close"');
    expect(closeBtnMarkup).toContain('size="18"');
  });

  it('首帧挂载即展示结构化暖纸选段骨架屏，且不使用 VSkeletonLoader', () => {
    const host = document.createElement('div');
    document.body.append(host);
    mountedApp = createApp({
      render: () =>
        h(NovelQuoteShareCard as Component, {
          quote: '如果这就是喜欢的话，那我也想试着去明白。',
          title: '终将成为你',
          author: '仲谷鳰',
          chapterLabel: '第 1 章 · 序章',
          shareUrl: 'https://moelian.example/novel/chapter/1',
        }),
    });
    const pinia = createPinia();
    mountedApp.use(pinia);
    mountedApp.use(createVuetify());
    setActivePinia(pinia);
    mountedApp.mount(host);

    const skeleton = host.querySelector('.novel-quote-share-card__skeleton');
    expect(skeleton).not.toBeNull();
    expect(
      skeleton?.querySelectorAll('.novel-quote-share-card__skeleton-line.moelian-skeleton').length,
    ).toBe(3);
    expect(
      skeleton?.querySelector('.novel-quote-share-card__skeleton-qr.moelian-skeleton'),
    ).not.toBeNull();
    expect(host.querySelector('.v-skeleton-loader')).toBeNull();

    const template = parseQuoteCard().template?.content ?? '';
    expect(template).not.toContain('<VSkeletonLoader');
  });
});
