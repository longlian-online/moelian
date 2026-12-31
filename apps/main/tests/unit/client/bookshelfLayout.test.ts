// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, KeepAlive, nextTick, ref } from 'vue';
import { compileStyle, parse } from 'vue/compiler-sfc';

import ShelfBookmark from '~/components/common/ShelfBookmark.vue';

vi.mock('#app/components/nuxt-link', async () => {
  const vue = await import('vue');
  return {
    default: vue.defineComponent({
      name: 'NuxtLink',
      props: { to: { type: String, default: undefined } },
      setup(props, { slots, attrs }) {
        return () => vue.h('a', { ...attrs, href: props.to }, slots.default?.());
      },
    }),
    createNuxtLinkVNode: vue.createVNode,
    createNuxtLinkBlock: vue.createBlock,
  };
});

let cleanupApp: (() => void) | undefined;

const COMMON_COMPONENTS_DIR = resolve(import.meta.dirname, '../../../app/components/common');
const IMG_TAG_RE = /<img\b[^>]*>/g;
const BOOKMARK_V_IF_RE = /<ShelfBookmark[^>]*v-if=/;
const DISPLAY_VUETIFY_SHELL_RE = /<V(?:Card|Row|Col)\b/;
const HOME_VUETIFY_SHELL_RE = /<V(?:Container|Row|Col)\b/;

const componentStyles = (file: string, id: string) => {
  const source = readFileSync(resolve(COMMON_COMPONENTS_DIR, file), 'utf8');
  return parse(source)
    .descriptor.styles.map(
      (style) => compileStyle({ source: style.content, filename: file, id, scoped: true }).code,
    )
    .join('\n');
};

const shelfStyles = componentStyles('BookshelfDisplay.vue', 'data-v-shelf');
const bookmarkStyles = componentStyles('ShelfBookmark.vue', 'data-v-bookmark');
const bookshelfHomeStyles = componentStyles('BookshelfHome.vue', 'data-v-home');
const floatingDockStyles = componentStyles('FloatingFilterDock.vue', 'data-v-dock');

const setTestViewportWidth = (width: number) => {
  const happyWindow = window as unknown as {
    happyDOM?: { setViewport: (viewport: { width: number; height?: number }) => void };
  };
  happyWindow.happyDOM?.setViewport({ width, height: 844 });
};

afterEach(() => {
  cleanupApp?.();
  cleanupApp = undefined;
  setTestViewportWidth(1024);
  document.head.innerHTML = '';
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('书架书签定位与懒加载', () => {
  it.each([
    ['书签样式后加载', [shelfStyles, bookmarkStyles]],
    ['书架样式后加载', [bookmarkStyles, shelfStyles]],
  ])('%s时桌面端脱离排版流、移动端隐藏', (_, styles) => {
    const mountFixture = () => {
      for (const css of styles) {
        const style = document.createElement('style');
        style.textContent = css;
        document.head.append(style);
      }
      document.body.innerHTML = `<div class="shelf-display" data-v-shelf>
			<div class="bookshelf" data-v-shelf>
				<div class="shelf-group" data-v-shelf>
					<div class="cards-grid" data-v-shelf>
						<div class="shelf-books-grid" data-v-shelf>
							<div class="shelf-pair" data-v-shelf>
								<div class="shelf-pair-books" data-v-shelf>
									<div class="book-col" data-v-shelf>
										<a class="bookmark shelf-bookmark" data-v-shelf data-v-bookmark></a>
									</div>
								</div>
							</div>
						</div>
					</div>
				</div>
			</div>
		</div>`;
      const bookmark = document.querySelector('.shelf-bookmark');
      if (!bookmark) throw new Error('缺少书签测试元素');
      return bookmark;
    };

    setTestViewportWidth(1280);
    const desktopBookmark = mountFixture();
    expect(getComputedStyle(desktopBookmark).position).toBe('absolute');
    expect(getComputedStyle(desktopBookmark).display).not.toBe('none');

    document.head.innerHTML = '';
    setTestViewportWidth(390);
    const mobileBookmark = mountFixture();
    expect(getComputedStyle(mobileBookmark).display).toBe('none');
  });

  it('书签底图与随机装饰图移出 SSR <img>，改用纯 CSS 背景承载且避免窄屏触发下载', () => {
    const source = readFileSync(resolve(COMMON_COMPONENTS_DIR, 'ShelfBookmark.vue'), 'utf8');
    const descriptor = parse(source).descriptor;
    const template = descriptor.template?.content ?? '';
    const script = descriptor.scriptSetup?.content ?? '';
    const imgTags = template.match(IMG_TAG_RE) ?? [];
    expect(imgTags).toHaveLength(0);
    expect(bookmarkStyles).toContain('base.webp');
    expect(script).toContain('onMounted');
    expect(script).toContain('IntersectionObserver');
    expect(script).not.toContain('useRandomArtwork');
  });
});

describe('书架书签标题排版', () => {
  it('书签以 CSS attr() 呈现竖排标题与作者避免重复 DOM 文本，列表保留清晰分隔符并保持竖排省略规则', () => {
    const bookmarkSource = readFileSync(
      resolve(COMMON_COMPONENTS_DIR, 'ShelfBookmark.vue'),
      'utf8',
    );
    const bookmarkTemplate = parse(bookmarkSource).descriptor.template?.content ?? '';
    expect(bookmarkTemplate).toContain(':data-title="props.title"');
    expect(bookmarkTemplate).toContain(':data-author="authorLabel"');
    expect(bookmarkTemplate).not.toContain('{{ props.title }}');
    expect(bookmarkTemplate).not.toContain('v-for="entry in characters"');
    expect(bookmarkStyles).toContain('content: attr(data-title)');
    expect(bookmarkStyles).toContain('content: attr(data-author)');

    const shelfSource = readFileSync(
      resolve(COMMON_COMPONENTS_DIR, 'BookshelfDisplay.vue'),
      'utf8',
    );
    const shelfTemplate = parse(shelfSource).descriptor.template?.content ?? '';
    expect(shelfTemplate).toContain('<span v-if="card" class="sr-only"> · </span>');

    const style = document.createElement('style');
    style.textContent = bookmarkStyles;
    document.head.append(style);
    document.body.innerHTML = `<span class="bookmark" data-v-bookmark>
      <span class="bookmark-title-area" data-v-bookmark>
        <span class="bookmark-title" data-title="Bloom Into You 终将成为你" data-v-bookmark></span>
      </span>
      <span class="bookmark-author" data-author="Sample Author" data-v-bookmark></span>
    </span>`;
    const title = document.querySelector('.bookmark-title');
    const author = document.querySelector('.bookmark-author');
    if (!title || !author) throw new Error('缺少书签标题测试元素');

    for (const element of [title, author]) {
      const computed = getComputedStyle(element);
      expect(computed.writingMode).toBe('vertical-rl');
      expect(computed.textOrientation).toBe('mixed');
      expect(computed.whiteSpace).toBe('nowrap');
      expect(computed.overflow).toBe('hidden');
      expect(computed.textOverflow).toBe('ellipsis');
    }
  });
});

describe('书架封面尺寸', () => {
  const bookStyles = componentStyles('Book3D.vue', 'data-v-book');
  it.each([
    ['书本样式后加载', [shelfStyles, bookStyles]],
    ['书架样式后加载', [bookStyles, shelfStyles]],
  ])('%s时不额外缩减封面宽度', (_, styles) => {
    for (const css of styles) {
      const style = document.createElement('style');
      style.textContent = css;
      document.head.append(style);
    }
    document.body.innerHTML = `<div class="bookshelf" data-v-shelf>
			<div class="my-card" data-v-shelf>
				<div class="book-3d-container book-3d-home" data-v-shelf data-v-book>
					<div class="book-3d-wrapper" data-v-book></div>
				</div>
			</div>
		</div>`;
    const wrapper = document.querySelector('.book-3d-wrapper');
    if (!wrapper) throw new Error('缺少封面测试元素');
    expect(getComputedStyle(wrapper).maxWidth).toBe('100%');
  });
});

describe('Safari 书体补丁的书架容器作用域', () => {
  const bookStyles = componentStyles('Book3D.vue', 'data-v-book');

  it.each([
    ['书架样式后加载', [bookStyles, shelfStyles], true],
    ['书体样式后加载', [shelfStyles, bookStyles], true],
    ['未启用补丁且书架样式后加载', [bookStyles, shelfStyles], false],
    ['未启用补丁且书体样式后加载', [shelfStyles, bookStyles], false],
  ] as const)('%s时仅对命中的书架书体覆盖 transform', (_, styles, enabled) => {
    for (const css of styles) {
      const style = document.createElement('style');
      style.textContent = css;
      document.head.append(style);
    }
    document.body.innerHTML = `<div class="shelf-display ${enabled ? 'safari-book3d-workaround' : ''}" data-v-shelf>
			<div class="book-3d-container book-3d-home" data-v-book>
				<div id="home-book" class="book-body" data-v-book></div>
			</div>
			<div class="book-3d-container" data-v-book>
				<div id="other-mode-book" class="book-body" data-v-book></div>
			</div>
		</div>
		<div class="book-3d-container book-3d-home" data-v-book>
			<div id="detail-book" class="book-body" data-v-book></div>
		</div>
		<div class="safari-book3d-workaround">
			<div class="book-3d-container book-3d-home" data-v-book>
				<div id="outside-home" class="book-body" data-v-book></div>
			</div>
		</div>`;
    const home = document.getElementById('home-book');
    const detail = document.getElementById('detail-book');
    const otherMode = document.getElementById('other-mode-book');
    const outside = document.getElementById('outside-home');
    if (!home || !detail || !otherMode || !outside) {
      throw new Error('缺少书体样式测试元素');
    }

    expect(getComputedStyle(home).transform).toBe(enabled ? 'translateZ(0)' : 'none');
    expect(getComputedStyle(detail).transform).toBe('none');
    expect(getComputedStyle(outside).transform).toBe('none');
    expect(getComputedStyle(otherMode).transform).toBe('rotateY(35deg)');
    expect(getComputedStyle(home).filter).toContain('drop-shadow(');
    expect(getComputedStyle(home).filter).toBe(getComputedStyle(detail).filter);
    expect(getComputedStyle(home).willChange).toBe('auto');
    expect(getComputedStyle(home).transformStyle).toBe('flat');
  });
});

describe('书架双端首帧纯 CSS 响应式布局', () => {
  it('桌面端通过 display: contents 合并 4 列并隐藏移动木板；窄屏拆为 2 列配对木板且隐藏桌面装饰', () => {
    document.body.innerHTML = `<div class="shelf-display" data-v-shelf>
      <div id="default-shelf" class="bookshelf" data-v-shelf>
        <div id="first-group" class="shelf-group" data-v-shelf>
          <div id="cards-grid" class="cards-grid" data-v-shelf>
            <div id="books-grid" class="shelf-books-grid" data-v-shelf>
              <div id="pair" class="shelf-pair" data-v-shelf>
                <div id="pair-books" class="shelf-pair-books" data-v-shelf>
                  <div class="book-col" data-v-shelf>
                    <a id="bookmark" class="shelf-bookmark" data-v-shelf></a>
                  </div>
                </div>
                <div id="mobile-board" class="shelf-board shelf-board--mobile" data-v-shelf>
                  <div id="labels" class="shelf-labels" data-v-shelf></div>
                </div>
              </div>
            </div>
          </div>
          <div id="desktop-board" class="shelf-board shelf-board--desktop" data-v-shelf>
            <div id="bracket" class="shelf-bracket" data-v-shelf></div>
          </div>
        </div>
        <div id="second-loading-group" class="shelf-group shelf-group--loading-desktop-only" data-v-shelf></div>
      </div>
    </div>
    <div class="shelf-display shelf-display--mobile-tabs" data-v-shelf>
      <div id="tabs-shelf" class="bookshelf" data-v-shelf></div>
    </div>`;

    const cardsGrid = document.getElementById('cards-grid');
    const booksGrid = document.getElementById('books-grid');
    const pair = document.getElementById('pair');
    const pairBooks = document.getElementById('pair-books');
    const mobileBoard = document.getElementById('mobile-board');
    const desktopBoard = document.getElementById('desktop-board');
    const labels = document.getElementById('labels');
    const bookmark = document.getElementById('bookmark');
    const secondLoadingGroup = document.getElementById('second-loading-group');
    const defaultShelf = document.getElementById('default-shelf');
    const tabsShelf = document.getElementById('tabs-shelf');
    if (
      !cardsGrid ||
      !booksGrid ||
      !pair ||
      !pairBooks ||
      !mobileBoard ||
      !desktopBoard ||
      !labels ||
      !bookmark ||
      !secondLoadingGroup ||
      !defaultShelf ||
      !tabsShelf
    ) {
      throw new Error('缺少书架响应式测试元素');
    }

    for (const width of [1280, 840]) {
      document.head.innerHTML = '';
      setTestViewportWidth(width);
      const style = document.createElement('style');
      style.textContent = shelfStyles;
      document.head.append(style);

      expect(getComputedStyle(booksGrid).display).toBe('grid');
      expect(getComputedStyle(pair).display).toBe('contents');
      expect(getComputedStyle(pairBooks).display).toBe('contents');
      expect(getComputedStyle(mobileBoard).display).toBe('none');
      expect(getComputedStyle(desktopBoard).display).not.toBe('none');
      expect(getComputedStyle(bookmark).display).not.toBe('none');
      expect(getComputedStyle(secondLoadingGroup).display).not.toBe('none');
      expect(getComputedStyle(cardsGrid).paddingRight).toBe('112px');
      expect(getComputedStyle(cardsGrid).paddingLeft).toBe('32px');
    }

    document.head.innerHTML = '';
    setTestViewportWidth(390);
    const mobileStyle = document.createElement('style');
    mobileStyle.textContent = shelfStyles;
    document.head.append(mobileStyle);

    expect(getComputedStyle(cardsGrid).paddingLeft).toBe('0px');
    expect(getComputedStyle(cardsGrid).paddingRight).toBe('0px');
    expect(getComputedStyle(booksGrid).display).toBe('block');
    expect(getComputedStyle(pair).display).toBe('block');
    expect(getComputedStyle(pairBooks).display).toBe('grid');
    expect(getComputedStyle(pairBooks).paddingLeft).toBe('20px');
    expect(getComputedStyle(pairBooks).paddingRight).toBe('20px');
    expect(getComputedStyle(pairBooks).marginBottom).toBe('-14px');
    expect(getComputedStyle(desktopBoard).display).toBe('none');
    expect(getComputedStyle(mobileBoard).display).toBe('flex');
    expect(getComputedStyle(mobileBoard).minHeight).toBe('54px');
    expect(getComputedStyle(mobileBoard).height).toBe('auto');
    expect(getComputedStyle(labels).display).toBe('grid');
    expect(getComputedStyle(labels).position).toBe('relative');
    expect(getComputedStyle(bookmark).display).toBe('none');
    expect(getComputedStyle(secondLoadingGroup).display).toBe('none');
    expect(getComputedStyle(defaultShelf).paddingTop).toBe('22px');
    expect(getComputedStyle(tabsShelf).paddingTop).toBe('44px');
  });

  it('书架分组与书签显隐不依赖 JS isMobile 分支，且书架容器移除空壳 Vuetify 布局组件', () => {
    const displaySource = readFileSync(
      resolve(COMMON_COMPONENTS_DIR, 'BookshelfDisplay.vue'),
      'utf8',
    );
    const displayDescriptor = parse(displaySource).descriptor;
    const displayScript = displayDescriptor.scriptSetup?.content ?? '';
    const displayTemplate = displayDescriptor.template?.content ?? '';

    expect(displayScript).not.toContain('isMobile.value');
    expect(displayTemplate).not.toMatch(BOOKMARK_V_IF_RE);
    expect(displayTemplate).not.toContain('isMobile && Boolean(slots.default)');
    expect(displayTemplate).not.toMatch(DISPLAY_VUETIFY_SHELL_RE);
    // 单例按需挂载 VTooltip（禁止为每张书卡实例化 activator="parent" 产生空 role="tooltip"），
    // 且必须受控监听 update:model-value 避免触发 Vuetify isPinned 导致无法按 Escape 关闭。
    expect(displayTemplate.match(/<VTooltip\b/g) ?? []).toHaveLength(1);
    expect(displayTemplate).not.toContain('activator="parent"');
    expect(displayTemplate).toContain('@update:model-value');
    expect(displayTemplate).toContain('EAGER_COVER_COUNT');
    expect(displayTemplate).toContain('HIGH_PRIORITY_COVER_COUNT');

    const homeSource = readFileSync(resolve(COMMON_COMPONENTS_DIR, 'BookshelfHome.vue'), 'utf8');
    const homeTemplate = parse(homeSource).descriptor.template?.content ?? '';
    expect(homeTemplate).not.toMatch(HOME_VUETIFY_SHELL_RE);
  });
});

describe('ShelfBookmark 静止态单层与悬停/失活 WAAPI 生命周期', () => {
  it('静止态仅渲染单层书签，hover 拆层并等 DOM 落位后启动摇摆，KeepAlive 失活时取消动画', async () => {
    const cancel = vi.fn<() => void>();
    const animate = vi.fn<() => Animation>(
      () => ({ cancel, onfinish: null }) as unknown as Animation,
    );

    vi.stubGlobal(
      'matchMedia',
      vi.fn<(query: string) => { matches: boolean }>((query) => ({
        matches: query === '(hover: hover)',
      })),
    );

    const activeView = ref<'bookmark' | 'other'>('bookmark');
    const BookmarkHost = defineComponent({
      name: 'BookmarkHost',
      setup() {
        return () =>
          h(ShelfBookmark, {
            title: '终将成为你',
            author: '仲谷鳰',
            to: '/manga/42',
            artworkKey: '/manga/42',
          });
      },
    });
    const OtherHost = defineComponent({
      name: 'OtherHost',
      setup: () => () => h('div', { class: 'other-view' }),
    });

    const app = createApp(
      defineComponent({
        setup() {
          return () =>
            h(KeepAlive, null, () => h(activeView.value === 'bookmark' ? BookmarkHost : OtherHost));
        },
      }),
    );

    const host = document.createElement('div');
    document.body.append(host);
    app.mount(host);
    cleanupApp = () => app.unmount();
    await nextTick();

    const link = host.querySelector<HTMLElement>('.bookmark');
    const paper = host.querySelector<HTMLElement>('.bookmark-layer--paper');
    if (!link || !paper) throw new Error('缺少书签渲染元素');

    Object.defineProperty(paper, 'animate', { configurable: true, value: animate });

    // 静止态不挂载顶部夹层，也不加裁切类。
    expect(host.querySelector('.bookmark-layer--clip')).toBeNull();
    expect(paper.classList.contains('bookmark-layer--paper-split')).toBe(false);

    // 未启动摇摆时移出指针直接早退，不分配 WAAPI 动画。
    link.dispatchEvent(new Event('pointerleave'));
    await nextTick();
    expect(animate).not.toHaveBeenCalled();

    // 悬停进入时先拆出 clip 层，待 nextTick 后再启动无限摇摆动画。
    link.dispatchEvent(new Event('pointerenter'));
    expect(animate).not.toHaveBeenCalled();
    await nextTick();
    expect(host.querySelector('.bookmark-layer--clip')).not.toBeNull();
    expect(paper.classList.contains('bookmark-layer--paper-split')).toBe(true);
    expect(animate).toHaveBeenCalledTimes(1);

    // KeepAlive 切走失活时立刻取消无限 WAAPI 动画，防止后台空转。
    activeView.value = 'other';
    await nextTick();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe('书架主页移动端快捷分类零 CLS 占位槽', () => {
  it('桌面端隐藏占位槽，移动端首帧启用容器查询与等高占位槽', () => {
    document.body.innerHTML = `<div class="shelf-page" data-v-home>
      <div id="shortcuts-host" class="shelf-shortcuts-host" data-v-home>
        <div id="shortcuts-slot" class="shelf-shortcuts-slot" data-v-home></div>
      </div>
    </div>`;

    const host = document.getElementById('shortcuts-host');
    const slot = document.getElementById('shortcuts-slot');
    if (!host || !slot) throw new Error('缺少快捷分类占位槽测试元素');

    setTestViewportWidth(1280);
    const desktopStyle = document.createElement('style');
    desktopStyle.textContent = bookshelfHomeStyles;
    document.head.append(desktopStyle);
    expect(getComputedStyle(host).display).toBe('none');

    document.head.innerHTML = '';
    setTestViewportWidth(390);
    const mobileStyle = document.createElement('style');
    mobileStyle.textContent = bookshelfHomeStyles;
    document.head.append(mobileStyle);
    expect(getComputedStyle(host).display).toBe('block');
    expect(bookshelfHomeStyles).toContain('container-type: inline-size');
    expect(bookshelfHomeStyles).toContain('100cqi');
  });
});

describe('首页推荐书架移动端首行间距与无冗余悬浮卡', () => {
  it('推荐书架关闭桌面冗余 tooltip，且移动端清零顶栏占位并收紧首行顶部间距', () => {
    const recommendFile = resolve(
      import.meta.dirname,
      '../../../app/components/home/HomeRecommendShelf.vue',
    );
    const recommendSource = readFileSync(recommendFile, 'utf8');
    const recommendDescriptor = parse(recommendSource).descriptor;
    const recommendTemplate = recommendDescriptor.template?.content ?? '';
    const recommendStyles = recommendDescriptor.styles
      .map(
        (style) =>
          compileStyle({
            source: style.content,
            filename: 'HomeRecommendShelf.vue',
            id: 'data-v-recommend',
            scoped: true,
          }).code,
      )
      .join('\n');

    expect(recommendTemplate).toContain('hide-tooltip');

    setTestViewportWidth(390);
    for (const css of [shelfStyles, recommendStyles]) {
      const style = document.createElement('style');
      style.textContent = css;
      document.head.append(style);
    }

    document.body.innerHTML = `<div class="recommend-shelf__body" data-v-recommend>
      <div class="shelf-display shelf-display--no-bookmarks" data-v-shelf>
        <div id="rec-bookshelf" class="bookshelf" data-v-shelf>
          <div class="shelf-group" data-v-shelf>
            <div class="cards-grid" data-v-shelf>
              <div class="shelf-books-grid" data-v-shelf>
                <div class="shelf-pair" data-v-shelf>
                  <div id="first-row" class="shelf-pair-books" data-v-shelf></div>
                </div>
                <div class="shelf-pair" data-v-shelf>
                  <div id="second-row" class="shelf-pair-books" data-v-shelf></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>`;

    const bookshelf = document.getElementById('rec-bookshelf');
    const firstRow = document.getElementById('first-row');
    const secondRow = document.getElementById('second-row');
    if (!bookshelf || !firstRow || !secondRow) throw new Error('缺少推荐书架测试元素');

    expect(getComputedStyle(bookshelf).paddingTop).toBe('0px');
    expect(getComputedStyle(firstRow).paddingTop).toBe('12px');
    expect(getComputedStyle(secondRow).paddingTop).toBe('26px');
  });
});

describe('书架双端统一底部悬浮筛选胶囊与回缩拉耳纯 CSS 布局', () => {
  it('FloatingFilterDock 与 WorkLibraryFilterBar 均不依赖 JS isMobile，双端纯 CSS 适配胶囊与拉耳尺寸', () => {
    const dockSource = readFileSync(
      resolve(COMMON_COMPONENTS_DIR, 'FloatingFilterDock.vue'),
      'utf8',
    );
    const filterSource = readFileSync(
      resolve(COMMON_COMPONENTS_DIR, 'WorkLibraryFilterBar.vue'),
      'utf8',
    );
    expect(dockSource).not.toContain('useDevice');
    expect(filterSource).not.toContain('useDevice');

    document.body.innerHTML = `<div class="floating-filter-host" data-v-dock>
      <div id="dock" class="filter-dock" data-v-dock>
        <div id="pill" class="dock-pill" data-v-dock></div>
      </div>
      <button id="peek-tab" class="dock-peek-tab" data-v-dock></button>
    </div>`;

    const dock = document.getElementById('dock');
    const pill = document.getElementById('pill');
    const peekTab = document.getElementById('peek-tab');
    if (!dock || !pill || !peekTab) {
      throw new Error('缺少筛选控件响应式测试元素');
    }

    setTestViewportWidth(1280);
    const desktopStyle = document.createElement('style');
    desktopStyle.textContent = floatingDockStyles;
    document.head.append(desktopStyle);
    expect(getComputedStyle(dock).position).toBe('fixed');
    expect(getComputedStyle(dock).display).toBe('flex');
    expect(getComputedStyle(pill).height).toBe('40px');
    expect(getComputedStyle(peekTab).bottom).toBe('0px');

    document.head.innerHTML = '';
    setTestViewportWidth(390);
    const mobileStyle = document.createElement('style');
    mobileStyle.textContent = floatingDockStyles;
    document.head.append(mobileStyle);
    expect(getComputedStyle(dock).position).toBe('fixed');
    expect(getComputedStyle(pill).height).toBe('36px');
    expect(getComputedStyle(peekTab).height).toBe('20px');

    dock.classList.add('filter-dock--open');
    expect(Number(getComputedStyle(dock).zIndex)).toBeGreaterThan(1000);
    const layoutCss = readFileSync(
      resolve(import.meta.dirname, '../../../app/assets/css/layout.css'),
      'utf8',
    );
    expect(layoutCss).toContain('.site-page-layout:has(.filter-dock) .back-to-top');
  });
});
