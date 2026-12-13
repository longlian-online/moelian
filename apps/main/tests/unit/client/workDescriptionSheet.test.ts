// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, ref, withDirectives } from 'vue';
import type { ObjectDirective } from 'vue';
import { compileStyle, parse } from 'vue/compiler-sfc';

import { useTextTruncation } from '~/composables/useTextTruncation';

const COMPONENTS_DIR = resolve(import.meta.dirname, '../../../app/components');

const readComponent = (relativePath: string) =>
  readFileSync(resolve(COMPONENTS_DIR, relativePath), 'utf8');

const compileComponentStyles = (relativePath: string, id: string) => {
  const source = readComponent(relativePath);
  return parse(source)
    .descriptor.styles.map(
      (style) =>
        compileStyle({ source: style.content, filename: relativePath, id, scoped: true }).code,
    )
    .join('\n');
};

const sheetStyles = compileComponentStyles('common/WorkDescriptionSheet.vue', 'data-v-desc-sheet');
const expandStyles = compileComponentStyles(
  'common/WorkDescriptionExpand.vue',
  'data-v-desc-expand',
);
const detailStyles = compileComponentStyles('common/WorkDetail.vue', 'data-v-work-detail');
const paperItemStyles = compileComponentStyles('common/WorkPaperItem.vue', 'data-v-paper-item');
const chapterListStyles = compileComponentStyles(
  'common/WorkChapterList.vue',
  'data-v-chapter-list',
);
const mobileNovelNavStyles = compileComponentStyles(
  'novel/MobileNovelChapterNav.vue',
  'data-v-mobile-novel-nav',
);

const mountStyles = (...styles: Array<string>) => {
  for (const css of styles) {
    const style = document.createElement('style');
    style.textContent = css;
    document.head.append(style);
  }
};

afterEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('移动端作品简介半屏面板与共享展开控件', () => {
  it('半屏面板具备高度约束、独立滚动区且标题完整展示不截断', () => {
    mountStyles(sheetStyles);

    document.body.innerHTML = `<section class="work-description-sheet" data-v-desc-sheet>
      <header class="sheet-header" data-v-desc-sheet>
        <div class="sheet-heading" data-v-desc-sheet>
          <h2 class="sheet-title" data-v-desc-sheet>这是一个特别长特别长的作品完整标题</h2>
        </div>
      </header>
      <div class="sheet-body" data-v-desc-sheet>
        <p class="sheet-description" data-v-desc-sheet>第一段简介\n第二段简介</p>
      </div>
    </section>`;

    const sheet = document.querySelector('.work-description-sheet');
    const title = document.querySelector('.sheet-title');
    const body = document.querySelector('.sheet-body');
    const description = document.querySelector('.sheet-description');
    if (!sheet || !title || !body || !description) {
      throw new Error('缺少简介半屏面板测试元素');
    }

    const sheetStyle = getComputedStyle(sheet);
    expect(sheetStyle.display).toBe('flex');
    expect(sheetStyle.flexDirection).toBe('column');
    expect(sheetStyle.minHeight).toBe('min(46dvh, 360px)');
    expect(sheetStyle.maxHeight).toBe('min(62dvh, calc(100dvh - 48px))');
    expect(sheetStyle.borderTopLeftRadius).toBe('20px');
    expect(sheetStyle.borderTopRightRadius).toBe('20px');

    const titleStyle = getComputedStyle(title);
    expect(titleStyle.overflowWrap).toBe('anywhere');
    expect(titleStyle.overflow).not.toBe('hidden');
    expect(sheetStyles).not.toContain('line-clamp');

    const bodyStyle = getComputedStyle(body);
    expect(bodyStyle.overflowY).toBe('auto');
    expect(bodyStyle.overscrollBehavior).toBe('contain');

    const descriptionStyle = getComputedStyle(description);
    expect(descriptionStyle.whiteSpace).toBe('pre-line');
    expect(descriptionStyle.overflowWrap).toBe('anywhere');

    const template = parse(readComponent('common/WorkDescriptionSheet.vue')).descriptor.template
      ?.content;
    expect(template).toContain('<v-bottom-sheet');
    expect(template).toContain('role="dialog"');
    expect(template).toContain('aria-modal="true"');
    expect(template).toContain('aria-label="关闭简介"');
  });

  it('WorkDescriptionExpand 在 detail 与 paper 变体下均保持右下角按钮遮罩样式', () => {
    mountStyles(expandStyles);

    document.body.innerHTML = `
      <span id="detail-overlay" class="description-expand-overlay description-expand-overlay--detail" data-v-desc-expand>
        <button id="detail-btn" class="description-expand-btn" data-v-desc-expand></button>
      </span>
      <span id="paper-overlay" class="description-expand-overlay description-expand-overlay--paper" data-v-desc-expand>
        <button id="paper-btn" class="description-expand-btn" data-v-desc-expand></button>
      </span>
    `;

    for (const [overlayId, btnId] of [
      ['detail-overlay', 'detail-btn'],
      ['paper-overlay', 'paper-btn'],
    ] as const) {
      const overlay = document.getElementById(overlayId);
      const btn = document.getElementById(btnId);
      if (!overlay || !btn) throw new Error('缺少展开按钮测试元素');

      const overlayStyle = getComputedStyle(overlay);
      expect(overlayStyle.position).toBe('absolute');
      expect(Number.parseFloat(overlayStyle.right)).toBe(0);
      expect(Number.parseFloat(overlayStyle.bottom)).toBe(0);
      expect(overlayStyle.zIndex).toBe('2');

      const btnStyle = getComputedStyle(btn);
      expect(btnStyle.borderRadius).toBe('6px');
      expect(btnStyle.borderStyle).toBe('solid');
    }
  });

  it('详情页复用 WorkDescriptionExpand 与 WorkDescriptionSheet 且仅移动端解除四行占位', () => {
    mountStyles(detailStyles);

    document.body.innerHTML = `<div class="detail-main-container" data-v-work-detail>
      <div class="detail-description" data-v-work-detail>
        <p id="desktop-desc" class="line-clamp-4 detail-description-text" data-v-work-detail></p>
      </div>
    </div>
    <div class="detail-main-container detail-main-container--mobile" data-v-work-detail>
      <div id="mobile-desc-box" class="detail-description" data-v-work-detail>
        <p id="mobile-desc" class="line-clamp-4 detail-description-text" data-v-work-detail></p>
      </div>
    </div>`;

    const desktopDesc = document.getElementById('desktop-desc');
    const mobileDescBox = document.getElementById('mobile-desc-box');
    const mobileDesc = document.getElementById('mobile-desc');
    if (!desktopDesc || !mobileDescBox || !mobileDesc) {
      throw new Error('缺少详情页简介测试元素');
    }

    expect(Number.parseFloat(getComputedStyle(desktopDesc).minHeight)).toBeGreaterThan(0);
    expect(Number.parseFloat(getComputedStyle(mobileDesc).minHeight)).toBe(0);
    expect(getComputedStyle(mobileDesc).overflowWrap).toBe('anywhere');
    expect(getComputedStyle(mobileDescBox).position).toBe('relative');

    const template =
      parse(readComponent('common/WorkDetail.vue')).descriptor.template?.content ?? '';
    expect(template).toContain('v-tooltip="props.mobile ? undefined : workDetail.description"');
    expect(template).toContain('<WorkDescriptionExpand');
    expect(template).toContain('<WorkDescriptionSheet');
  });

  it('搜索结果与大家都在看卡片保留整卡跳转并支持移动端简介展开', () => {
    mountStyles(paperItemStyles);

    document.body.innerHTML = `<article class="work-paper-item" data-v-paper-item>
      <div class="work-paper-content" data-v-paper-item>
        <div class="work-paper-cover" data-v-paper-item></div>
        <div class="work-paper-info" data-v-paper-item>
          <div class="work-paper-description-box" data-v-paper-item>
            <p class="work-paper-description" data-v-paper-item></p>
          </div>
        </div>
      </div>
    </article>`;

    const item = document.querySelector('.work-paper-item');
    const cover = document.querySelector('.work-paper-cover');
    const info = document.querySelector('.work-paper-info');
    const descBox = document.querySelector('.work-paper-description-box');
    if (!item || !cover || !info || !descBox) {
      throw new Error('缺少搜索卡片测试元素');
    }

    expect(getComputedStyle(item).position).toBe('relative');
    expect(getComputedStyle(cover).isolation).toBe('isolate');
    expect(getComputedStyle(info).overflow).not.toBe('hidden');
    expect(getComputedStyle(descBox).position).toBe('relative');

    const template =
      parse(readComponent('common/WorkPaperItem.vue')).descriptor.template?.content ?? '';
    expect(template).toContain('<article class="work-paper-item">');
    expect(template).toContain('<NuxtLink class="work-paper-link"');
    expect(template).toContain('variant="paper"');
    expect(template).toContain('<WorkDescriptionExpand');
    expect(template).toContain('<WorkDescriptionSheet');
  });
});

describe('章节列表两行显示与小说阅读器下拉换行', () => {
  it('WorkChapterList 支持两行章节标题并在移动端禁用悬浮提示', () => {
    mountStyles(chapterListStyles);

    document.body.innerHTML = `<div class="detail-chapter-grid" data-v-chapter-list>
      <a class="chapter-btn" data-v-chapter-list>
        <span class="chapter-btn-text" data-v-chapter-list>第一话 超长章节标题测试换行显示效果</span>
      </a>
    </div>`;

    const text = document.querySelector('.chapter-btn-text');
    if (!text) throw new Error('缺少章节标题测试元素');

    const textStyle = getComputedStyle(text);
    expect(textStyle.whiteSpace).toBe('normal');
    expect(textStyle.overflowWrap).toBe('anywhere');
    expect(chapterListStyles).toContain('display: -webkit-box');
    expect(chapterListStyles).toContain('-webkit-line-clamp: 2');
    expect(chapterListStyles).toContain('line-clamp: 2');

    const template =
      parse(readComponent('common/WorkChapterList.vue')).descriptor.template?.content ?? '';
    expect(template).toContain('v-tooltip="mobile ? undefined : chip.label"');
    expect(template).toContain('v-tooltip="mobile ? undefined : item.title"');
  });

  it('MobileNovelChapterNav 为章节下拉列表启用自动换行与最大宽度限制', () => {
    mountStyles(mobileNovelNavStyles);

    document.body.innerHTML = `<div class="novel-chapter-menu">
      <div class="v-list-item-title">第一章 很长的章节标题用于验证小说下拉菜单不会单行截断</div>
    </div>`;

    const itemTitle = document.querySelector('.novel-chapter-menu .v-list-item-title');
    if (!itemTitle) throw new Error('缺少小说章节菜单测试元素');

    const style = getComputedStyle(itemTitle);
    expect(style.whiteSpace).toBe('normal');
    expect(style.overflowWrap).toBe('anywhere');

    const template =
      parse(readComponent('novel/MobileNovelChapterNav.vue')).descriptor.template?.content ?? '';
    expect(template).toContain('novel-chapter-menu');
    expect(template).toContain(':menu-props=');
  });
});

describe('useTextTruncation', () => {
  it('按启用状态与容器溢出高度动态计算截断状态', async () => {
    const enabled = ref(false);
    const sourceText = ref('短简介');
    let scrollHeight = 40;
    let clientHeight = 40;
    let truncatedRef: ReturnType<typeof useTextTruncation> | undefined;

    const app = createApp(
      defineComponent({
        setup() {
          const box = ref<HTMLElement | null>(null);
          truncatedRef = useTextTruncation(
            box,
            () => enabled.value,
            () => sourceText.value,
          );
          return () =>
            h('p', {
              ref: (el) => {
                if (el instanceof HTMLElement) {
                  Object.defineProperty(el, 'scrollHeight', {
                    configurable: true,
                    get: () => scrollHeight,
                  });
                  Object.defineProperty(el, 'clientHeight', {
                    configurable: true,
                    get: () => clientHeight,
                  });
                  box.value = el;
                }
              },
            });
        },
      }),
    );

    const host = document.createElement('div');
    document.body.append(host);
    app.mount(host);
    await nextTick();
    expect(truncatedRef?.value).toBe(false);

    enabled.value = true;
    scrollHeight = 120;
    clientHeight = 64;
    sourceText.value = '很长的简介内容触发截断重新测量';
    await nextTick();
    expect(truncatedRef?.value).toBe(true);

    enabled.value = false;
    await nextTick();
    expect(truncatedRef?.value).toBe(false);

    app.unmount();
  });
});

describe('v-tooltip 指令在空值与非空值间切换', () => {
  it('挂载时为 undefined 不渲染浮层，切换为字符串后可正常挂载与卸载', async () => {
    vi.resetModules();
    const directives = new Map<
      string,
      ObjectDirective<HTMLElement, string | undefined, string, string>
    >();

    vi.stubGlobal('h', h);
    vi.doMock('#app/nuxt', () => ({
      defineNuxtPlugin: <T>(setup: T) => setup,
    }));

    vi.doMock('vuetify/components', () => ({
      VTooltip: defineComponent({
        name: 'VTooltip',
        props: {
          activator: { type: Object, required: false, default: undefined },
          location: { type: String, required: false, default: undefined },
          eager: { type: Boolean, required: false, default: false },
          maxWidth: { type: String, required: false, default: undefined },
          contentClass: { type: String, required: false, default: undefined },
        },
        setup(_, { slots }) {
          return () => h('div', { class: 'mock-v-tooltip' }, slots.default?.());
        },
      }),
    }));

    const text = ref<string | undefined>(undefined);
    let targetEl: (HTMLElement & { _tooltipContainer?: HTMLDivElement }) | undefined;

    const app = createApp(
      defineComponent({
        setup() {
          return () => {
            const directive = directives.get('tooltip');
            const vnode = h('span', {
              ref: (el) => {
                if (el instanceof HTMLElement) targetEl = el;
              },
            });
            return directive ? withDirectives(vnode, [[directive, text.value, 'bottom']]) : vnode;
          };
        },
      }),
    );

    const plugin = (await import('~/plugins/tooltipDirective')).default as (nuxtApp: {
      vueApp: {
        _context: typeof app._context;
        directive: (
          name: string,
          def: ObjectDirective<HTMLElement, string | undefined, string, string>,
        ) => void;
      };
    }) => void;

    plugin({
      vueApp: {
        _context: app._context,
        directive: (name, def) => {
          directives.set(name, def);
        },
      },
    });
    if (!directives.has('tooltip')) {
      throw new Error('tooltip 指令未注册');
    }

    const host = document.createElement('div');
    document.body.append(host);
    app.mount(host);
    expect(targetEl?._tooltipContainer).toBeUndefined();

    text.value = '完整作品简介';
    await nextTick();
    const container = targetEl?._tooltipContainer;
    expect(container?.textContent).toBe('完整作品简介');

    text.value = undefined;
    await nextTick();
    expect(container?.textContent).toBe('');

    app.unmount();
    expect(targetEl?._tooltipContainer).toBeUndefined();
  });
});
