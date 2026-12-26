// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { compileStyle, parse } from 'vue/compiler-sfc';

const COMMON_COMPONENTS_DIR = resolve(import.meta.dirname, '../../../app/components/common');
const IMG_TAG_RE = /<img\b[^>]*>/g;
const BOOKMARK_V_IF_RE = /<ShelfBookmark[^>]*v-if=/;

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

  it('书签底图与装饰图均声明 loading="lazy" 以避免窄屏隐藏节点触发下载', () => {
    const source = readFileSync(resolve(COMMON_COMPONENTS_DIR, 'ShelfBookmark.vue'), 'utf8');
    const template = parse(source).descriptor.template?.content ?? '';
    const imgTags = template.match(IMG_TAG_RE) ?? [];
    expect(imgTags.length).toBeGreaterThanOrEqual(2);
    for (const tag of imgTags) {
      expect(tag).toContain('loading="lazy"');
    }
  });
});

describe('书架书签标题排版', () => {
  it('标题直接渲染连续文本并采用 mixed 竖排方向与省略规则', () => {
    const source = readFileSync(resolve(COMMON_COMPONENTS_DIR, 'ShelfBookmark.vue'), 'utf8');
    const template = parse(source).descriptor.template?.content ?? '';
    expect(template).toContain('<span class="bookmark-title">{{ props.title }}</span>');
    expect(template).not.toContain('v-for="entry in characters"');

    const style = document.createElement('style');
    style.textContent = bookmarkStyles;
    document.head.append(style);
    document.body.innerHTML = `<span class="bookmark" data-v-bookmark>
      <span class="bookmark-title-area" data-v-bookmark>
        <span class="bookmark-title" data-v-bookmark>Bloom Into You 终将成为你</span>
      </span>
      <span class="bookmark-author" data-v-bookmark>Sample Author</span>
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

  it('书架分组与书签显隐不依赖 JS isMobile 分支，且移除多余 Vuetify 空壳与冗余双层节点', () => {
    const shelfSource = readFileSync(
      resolve(COMMON_COMPONENTS_DIR, 'BookshelfDisplay.vue'),
      'utf8',
    );
    const shelfDescriptor = parse(shelfSource).descriptor;
    const shelfScript = shelfDescriptor.scriptSetup?.content ?? '';
    const shelfTemplate = shelfDescriptor.template?.content ?? '';

    expect(shelfScript).not.toContain('isMobile.value');
    expect(shelfTemplate).not.toMatch(BOOKMARK_V_IF_RE);
    expect(shelfTemplate).not.toContain('isMobile && Boolean(slots.default)');
    expect(shelfTemplate).not.toContain('<VCard');
    expect(shelfTemplate).not.toContain('<VRow');
    expect(shelfTemplate).not.toContain('<VCol');

    const bookmarkSource = readFileSync(
      resolve(COMMON_COMPONENTS_DIR, 'ShelfBookmark.vue'),
      'utf8',
    );
    const bookmarkTemplate = parse(bookmarkSource).descriptor.template?.content ?? '';
    expect(bookmarkTemplate).not.toContain("v-for=\"layer in ['clip', 'paper']\"");
    expect(bookmarkTemplate).toContain('v-if="clipSplitActive"');

    const book3dSource = readFileSync(resolve(COMMON_COMPONENTS_DIR, 'Book3D.vue'), 'utf8');
    const book3dTemplate = parse(book3dSource).descriptor.template?.content ?? '';
    expect(book3dTemplate).not.toContain('<VImg');
    expect(book3dTemplate).not.toContain('book-cover-reveal');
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
