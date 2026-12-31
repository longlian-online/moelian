// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, ref } from 'vue';
import { compileStyle, parse } from 'vue/compiler-sfc';
import { createVuetify } from 'vuetify';

import type { PublicWorkSummary } from '@moelian/contracts/public';
import WorkDescriptionExpand from '~/components/common/WorkDescriptionExpand.vue';
import WorkDescriptionSheet from '~/components/common/WorkDescriptionSheet.vue';
import WorkPaperItem from '~/components/common/WorkPaperItem.vue';
import MobileNovelChapterNav from '~/components/novel/MobileNovelChapterNav.vue';
import {
  provideWorkDescriptionSheet,
  useWorkDescriptionPreview,
} from '~/composables/useWorkDescriptionSheet';
import { SITE_THEMES } from '~/utils/siteTheme';

const deviceMock = vi.hoisted(() => ({ isMobile: false }));

vi.mock('#app/components/nuxt-link', async () => {
  const vue = await import('vue');
  return {
    default: vue.defineComponent({
      name: 'NuxtLink',
      props: {
        to: { type: String, default: undefined },
      },
      setup(props, { slots }) {
        return () => vue.h('a', { href: props.to }, slots.default?.());
      },
    }),
    createNuxtLinkVNode: vue.createVNode,
    createNuxtLinkBlock: vue.createBlock,
  };
});
vi.mock('~/composables/useDevice', () => ({
  useDevice: () => ({ isMobile: ref(deviceMock.isMobile) }),
}));
vi.mock('~/composables/useSiteTheme', () => ({
  useSiteTheme: () => ({
    hasSeasonalTheme: false,
    isSeasonalActive: ref(false),
    themeKey: ref('default'),
    themeConfig: ref(SITE_THEMES.default),
    toggleSeasonalTheme: () => {},
  }),
}));

const APP_DIR = resolve(import.meta.dirname, '../../../app');
const COMPONENTS_DIR = resolve(APP_DIR, 'components');

const compileSfcStyles = (absolutePath: string, filename: string, id: string) => {
  const source = readFileSync(absolutePath, 'utf8');
  return parse(source)
    .descriptor.styles.map(
      (style) => compileStyle({ source: style.content, filename, id, scoped: true }).code,
    )
    .join('\n');
};

const compileComponentStyles = (relativePath: string, id: string) =>
  compileSfcStyles(resolve(COMPONENTS_DIR, relativePath), relativePath, id);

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

const sampleWork: PublicWorkSummary = {
  id: 42,
  contentType: 'Manga',
  title: '终将成为你',
  author: '仲谷鳰',
  group: '喵萌汉化组',
  coverUrl: null,
  description: '这是一段很长很长的作品简介，用于在移动端卡片中触发截断展开。',
  serialStatus: 'Completed',
  lengthType: 'Long',
  publishedChapterCount: 45,
  lastChapterSortOrder: 45,
  lastChapterPublishedAt: null,
  tags: [],
};

const setTestViewportWidth = (width: number) => {
  const happyWindow = window as unknown as {
    happyDOM?: { setViewport: (viewport: { width: number; height?: number }) => void };
  };
  happyWindow.happyDOM?.setViewport({ width, height: 844 });
};

let cleanupApp: (() => void) | undefined;

beforeEach(() => {
  setTestViewportWidth(1024);
  vi.stubGlobal('visualViewport', {
    width: 390,
    height: 844,
    offsetLeft: 0,
    offsetTop: 0,
    scale: 1,
    addEventListener: vi.fn<() => void>(),
    removeEventListener: vi.fn<() => void>(),
  });
});

afterEach(() => {
  cleanupApp?.();
  cleanupApp = undefined;
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('WorkDescriptionSheet 真实 Vuetify 交互与无障碍行为', () => {
  it('打开时仅外层声明单层 dialog 并绑定 aria-labelledby，空白标题回退且关闭后恢复焦点', async () => {
    const visible = ref(false);
    const title = ref<string | undefined>('特别长的作品标题');
    const description = ref('第一段简介\n第二段简介');
    const triggerButton = document.createElement('button');
    triggerButton.textContent = '展开';
    document.body.append(triggerButton);

    const app = createApp(
      defineComponent({
        setup() {
          return () =>
            h(WorkDescriptionSheet, {
              modelValue: visible.value,
              'onUpdate:modelValue': (value: boolean) => {
                visible.value = value;
              },
              title: title.value,
              description: description.value,
              returnFocusTo: triggerButton,
            });
        },
      }),
    );
    app.use(createVuetify());

    const host = document.createElement('div');
    document.body.append(host);
    app.mount(host);
    cleanupApp = () => app.unmount();

    visible.value = true;
    await nextTick();
    await nextTick();

    const dialogs = document.body.querySelectorAll('[role="dialog"]');
    expect(dialogs).toHaveLength(1);
    const dialog = dialogs[0];
    const heading = document.body.querySelector('h2.sheet-title');
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(dialog?.getAttribute('aria-labelledby')).toBe(heading?.id);
    expect(document.body.querySelector('.sheet-eyebrow')?.textContent).toBe('作品简介');
    expect(heading?.textContent).toBe('特别长的作品标题');
    expect(document.body.querySelector('.sheet-description')?.textContent).toBe(
      '第一段简介\n第二段简介',
    );

    title.value = '   ';
    await nextTick();
    expect(document.body.querySelector('.sheet-eyebrow')).toBeNull();
    expect(document.body.querySelector('h2.sheet-title')?.textContent).toBe('作品简介');

    const closeBtn = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="关闭简介"]',
    );
    if (!closeBtn) throw new Error('缺少关闭按钮');
    closeBtn.click();
    await nextTick();
    await nextTick();

    expect(visible.value).toBe(false);
    expect(document.activeElement).toBe(triggerButton);
  });
});

describe('布局级单实例抽屉与共享预览状态机', () => {
  it('多个卡片共享单个抽屉，并随 isMobile、路由与作品切换自动关闭', async () => {
    const mobile = ref(true);
    const routeKey = ref('/search?key=yuri');
    const cardAId = ref(1);

    const CardHarness = defineComponent({
      props: {
        workId: { type: Number, required: true },
        title: { type: String, required: true },
        description: { type: String, required: true },
      },
      setup(props) {
        const elementRef = ref<HTMLElement | null>(null);
        const { isTruncated, isExpanded, openSheet } = useWorkDescriptionPreview({
          elementRef,
          mobile,
          sourceKey: () => props.workId,
          title: () => props.title,
          description: () => props.description,
        });
        return () =>
          h('div', { class: `card-${props.workId}` }, [
            h(
              'p',
              {
                ref: (el) => {
                  if (el instanceof HTMLElement) {
                    Object.defineProperty(el, 'scrollHeight', {
                      configurable: true,
                      get: () => 120,
                    });
                    Object.defineProperty(el, 'clientHeight', {
                      configurable: true,
                      get: () => 60,
                    });
                    elementRef.value = el;
                  }
                },
              },
              props.description,
            ),
            mobile.value && isTruncated.value
              ? h(WorkDescriptionExpand, {
                  compact: true,
                  expanded: isExpanded.value,
                  onExpand: openSheet,
                })
              : null,
          ]);
      },
    });

    const app = createApp(
      defineComponent({
        setup() {
          const { visible, title, description, returnFocusTo } = provideWorkDescriptionSheet({
            mobile,
            routeKey,
          });
          return () =>
            h('div', [
              h(CardHarness, { workId: cardAId.value, title: '作品 A', description: '简介 A' }),
              h(CardHarness, { workId: 2, title: '作品 B', description: '简介 B' }),
              h(WorkDescriptionSheet, {
                modelValue: visible.value,
                'onUpdate:modelValue': (value: boolean) => {
                  visible.value = value;
                },
                title: title.value,
                description: description.value,
                returnFocusTo: returnFocusTo.value,
              }),
            ]);
        },
      }),
    );
    app.use(createVuetify());

    const host = document.createElement('div');
    document.body.append(host);
    app.mount(host);
    cleanupApp = () => app.unmount();

    await nextTick();
    await nextTick();

    const btnA = host.querySelector<HTMLButtonElement>('.card-1 .description-expand-btn');
    const btnB = host.querySelector<HTMLButtonElement>('.card-2 .description-expand-btn');
    if (!btnA || !btnB) throw new Error('缺少卡片展开按钮');

    btnA.click();
    await nextTick();
    await nextTick();
    expect(document.body.querySelectorAll('.v-overlay--active[role="dialog"]')).toHaveLength(1);
    expect(document.body.querySelector('.sheet-title')?.textContent).toBe('作品 A');
    expect(btnA.getAttribute('aria-expanded')).toBe('true');
    expect(btnB.getAttribute('aria-expanded')).toBe('false');

    // 切换到 B 打开时，仍只有一个抽屉实例且展开态归属切换到 B。
    btnB.click();
    await nextTick();
    await nextTick();
    expect(document.body.querySelectorAll('.v-overlay--active[role="dialog"]')).toHaveLength(1);
    expect(document.body.querySelector('.sheet-title')?.textContent).toBe('作品 B');
    expect(btnA.getAttribute('aria-expanded')).toBe('false');
    expect(btnB.getAttribute('aria-expanded')).toBe('true');

    // A 切换 sourceKey 不应误关 B 打开的抽屉。
    cardAId.value = 3;
    await nextTick();
    expect(document.body.querySelectorAll('.v-overlay--active[role="dialog"]')).toHaveLength(1);

    // 路由切换自动关闭抽屉。
    routeKey.value = '/manga/2';
    await nextTick();
    expect(document.body.querySelectorAll('.v-overlay--active[role="dialog"]')).toHaveLength(0);

    // 再次打开后切到桌面端自动关闭。
    btnB.click();
    await nextTick();
    await nextTick();
    expect(document.body.querySelectorAll('.v-overlay--active[role="dialog"]')).toHaveLength(1);
    mobile.value = false;
    await nextTick();
    expect(document.body.querySelectorAll('.v-overlay--active[role="dialog"]')).toHaveLength(0);
  });
});

describe('WorkPaperItem 双端统一卡片结构边界', () => {
  it('桌面端与移动端统一渲染 article 根节点与伸展链接 NuxtLink', async () => {
    const mobile = ref(false);
    const mountCard = () => {
      const app = createApp(
        defineComponent({
          setup() {
            provideWorkDescriptionSheet({ mobile, routeKey: '/search' });
            return () => h(WorkPaperItem, { work: sampleWork, showType: true });
          },
        }),
      );
      app.use(createVuetify());
      const host = document.createElement('div');
      document.body.append(host);
      app.mount(host);
      return { app, host };
    };

    deviceMock.isMobile = false;
    const desktop = mountCard();
    cleanupApp = () => desktop.app.unmount();
    await nextTick();
    expect(desktop.host.firstElementChild?.tagName).toBe('ARTICLE');
    expect(desktop.host.querySelector('a.work-paper-link')?.getAttribute('href')).toBe('/manga/42');
    desktop.app.unmount();

    deviceMock.isMobile = true;
    mobile.value = true;
    const mobileCard = mountCard();
    cleanupApp = () => mobileCard.app.unmount();
    await nextTick();
    expect(mobileCard.host.firstElementChild?.tagName).toBe('ARTICLE');
    expect(mobileCard.host.querySelector('a.work-paper-link')?.getAttribute('href')).toBe(
      '/manga/42',
    );
  });
});

describe('样式与章节菜单布局回归保护', () => {
  it.each([
    ['Vuetify 样式后加载', true],
    ['组件样式后加载', false],
  ])('半屏面板外层选择器在%s时始终胜过 Vuetify 默认圆角与溢出规则', (_, vuetifyLast) => {
    const vuetifyDefault = `.v-bottom-sheet > .v-bottom-sheet__content.v-overlay__content { border-radius: 0; overflow: visible; }`;
    mountStyles(...(vuetifyLast ? [sheetStyles, vuetifyDefault] : [vuetifyDefault, sheetStyles]));

    document.body.innerHTML = `<div class="v-bottom-sheet">
      <div class="v-bottom-sheet__content v-overlay__content work-description-sheet-content"></div>
    </div>`;

    const content = document.querySelector('.work-description-sheet-content');
    if (!content) throw new Error('缺少抽屉外层容器');
    const style = getComputedStyle(content);
    expect(style.borderTopLeftRadius).toBe('20px');
    expect(style.borderTopRightRadius).toBe('20px');
    expect(style.overflow).toBe('hidden');
  });

  it('WorkDescriptionExpand 继承宿主字号与行高，paper 卡片不按 16px 放大遮挡上一行', () => {
    setTestViewportWidth(390);
    mountStyles(detailStyles, paperItemStyles, expandStyles);

    document.body.innerHTML = `<div class="detail-main-container" data-v-work-detail>
      <div class="detail-description" data-v-work-detail>
        <p id="detail-text" class="line-clamp-4 detail-description-text" data-v-work-detail></p>
        <span id="detail-overlay" class="description-expand-overlay" data-v-desc-expand></span>
      </div>
    </div>
    <article class="work-paper-item" data-v-paper-item>
      <div class="work-paper-description-box" data-v-paper-item>
        <p id="paper-text" class="work-paper-description" data-v-paper-item></p>
        <span id="paper-overlay" class="description-expand-overlay description-expand-overlay--compact" data-v-desc-expand></span>
      </div>
    </article>`;

    const detailOverlay = document.getElementById('detail-overlay');
    const detailText = document.getElementById('detail-text');
    const paperOverlay = document.getElementById('paper-overlay');
    const paperText = document.getElementById('paper-text');
    if (!detailOverlay || !detailText || !paperOverlay || !paperText) {
      throw new Error('缺少展开遮罩测试元素');
    }

    expect(getComputedStyle(detailOverlay).fontSize).toBe('14px');
    expect(Number.parseFloat(getComputedStyle(detailText).minHeight)).toBe(0);
    expect(getComputedStyle(paperOverlay).fontSize).toBe('12px');
    expect(getComputedStyle(paperOverlay).lineHeight).toBe(getComputedStyle(paperText).lineHeight);
  });

  it('WorkDetail 桌面端保持继续阅读与书架按钮左右并排，移动端纵向堆叠并区分书签两态', () => {
    setTestViewportWidth(1280);
    mountStyles(detailStyles);

    document.body.innerHTML = `<div class="detail-main-container" data-v-work-detail>
      <div id="action-wrap" class="detail-action-button" data-v-work-detail>
        <div id="action-content" class="read-action-content" data-v-work-detail>
          <div id="action-row" class="detail-action-row" data-v-work-detail>
            <a id="read-btn" class="start-read-btn has-progress" data-v-work-detail></a>
            <button id="shelf-unsaved" class="btn-shelf" data-v-work-detail></button>
            <button id="shelf-saved" class="btn-shelf is-saved" data-v-work-detail></button>
          </div>
          <p class="read-copyright" data-v-work-detail></p>
        </div>
        <span class="notebook-doodle notebook-doodle--info" data-v-work-detail></span>
      </div>
    </div>`;

    const actionWrap = document.getElementById('action-wrap');
    const actionContent = document.getElementById('action-content');
    const actionRow = document.getElementById('action-row');
    const readBtn = document.getElementById('read-btn');
    const shelfUnsaved = document.getElementById('shelf-unsaved');
    const shelfSaved = document.getElementById('shelf-saved');
    if (!actionWrap || !actionContent || !actionRow || !readBtn || !shelfUnsaved || !shelfSaved) {
      throw new Error('缺少详情页操作区测试元素');
    }

    expect(getComputedStyle(actionWrap).alignItems).toBe('flex-end');
    expect(getComputedStyle(actionWrap).flexDirection).not.toBe('column');
    expect(getComputedStyle(actionContent).flexDirection).toBe('column');
    expect(getComputedStyle(actionRow).flexWrap).toBe('nowrap');
    expect(Number.parseFloat(getComputedStyle(readBtn).minWidth)).toBe(0);
    expect(getComputedStyle(shelfUnsaved).flexShrink).toBe('0');
    expect(getComputedStyle(shelfUnsaved).borderStyle).toBe('solid');
    expect(getComputedStyle(shelfSaved).borderStyle).toBe('solid');
    expect(getComputedStyle(shelfSaved).borderColor).not.toBe(
      getComputedStyle(shelfUnsaved).borderColor,
    );

    document.head.innerHTML = '';
    setTestViewportWidth(390);
    mountStyles(detailStyles);
    expect(getComputedStyle(actionRow).flexDirection).toBe('column');
    expect(getComputedStyle(readBtn).width).toBe('100%');
    expect(getComputedStyle(readBtn).paddingLeft).toBe('12px');
    expect(getComputedStyle(readBtn).paddingRight).toBe('12px');
    expect(getComputedStyle(shelfUnsaved).width).toBe('100%');
    const mobileBlockIndex = detailStyles.indexOf('@media (max-width: 760px)');
    expect(mobileBlockIndex).toBeGreaterThan(-1);
    expect(detailStyles.slice(mobileBlockIndex)).toContain(
      '.detail-main-card .detail-cover-wrapper[data-v-work-detail]::after',
    );
  });

  it('分类标签页复用双端统一的 FloatingFilterDock 且不依赖 JS useDevice 拆分壳层', () => {
    const classifySource = readFileSync(resolve(APP_DIR, 'pages/classify/[tagId].vue'), 'utf8');
    expect(classifySource).toContain('<FloatingFilterDock');
    expect(classifySource).toContain('<FloatingFilterRow');
    expect(classifySource).not.toContain('useDevice');
    expect(classifySource).not.toContain('<VBottomSheet');
  });

  it('WorkChapterList 支持两行换行且 MobileNovelChapterNav 渲染带有效宽度约束的章节下拉菜单', async () => {
    mountStyles(chapterListStyles, mobileNovelNavStyles);

    document.body.innerHTML = `<div class="detail-chapter-grid" data-v-chapter-list>
      <a class="chapter-btn" data-v-chapter-list>
        <span class="chapter-btn-text" data-v-chapter-list>超长章节标题</span>
      </a>
    </div>
    <div class="novel-chapter-menu">
      <div class="v-list-item-title">第一章 很长的章节标题</div>
    </div>`;

    const chapterText = document.querySelector('.chapter-btn-text');
    const menuTitle = document.querySelector('.novel-chapter-menu .v-list-item-title');
    if (!chapterText || !menuTitle) throw new Error('缺少章节换行测试元素');

    expect(getComputedStyle(chapterText).whiteSpace).toBe('normal');
    expect(getComputedStyle(chapterText).overflowWrap).toBe('anywhere');
    expect(getComputedStyle(menuTitle).whiteSpace).toBe('normal');
    expect(getComputedStyle(menuTitle).overflowWrap).toBe('anywhere');

    const app = createApp(
      defineComponent({
        setup() {
          return () =>
            h(MobileNovelChapterNav, {
              chapters: [
                {
                  id: 1,
                  sortOrder: 1,
                  title: '第一章 超长章节标题',
                  pageCount: null,
                  wordCount: 1200,
                },
              ],
              selectedChapterId: 1,
              isFirstChapter: true,
              isLastChapter: true,
              prevChapter: null,
              nextChapter: null,
              navigateToChapter: () => {},
            });
        },
      }),
    );
    app.use(createVuetify());

    const host = document.createElement('div');
    document.body.append(host);
    app.mount(host);
    cleanupApp = () => app.unmount();
    await nextTick();

    const selectField = host.querySelector<HTMLElement>('.v-field');
    if (!selectField) throw new Error('缺少章节选择输入框');
    selectField.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    await nextTick();
    await nextTick();

    const menuContent = document.body.querySelector<HTMLElement>('.v-select__content');
    const menuList = document.body.querySelector<HTMLElement>('.novel-chapter-menu');
    expect(menuList).not.toBeNull();
    expect(menuContent?.style.width).toBe('calc(100% - 32px)');
    // Vuetify connectedLocationStrategy 仅能解析数字型 maxWidth，非 NaN 才不会退回 Infinity。
    expect(Number.parseFloat(menuContent?.style.maxWidth ?? '')).toBeLessThanOrEqual(420);
  });
});
