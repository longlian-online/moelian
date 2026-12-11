// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { compileStyle, parse } from 'vue/compiler-sfc';

const COMMON_COMPONENTS_DIR = resolve(import.meta.dirname, '../../../app/components/common');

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

afterEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

describe('书架书签定位', () => {
  it.each([
    ['书签样式后加载', [shelfStyles, bookmarkStyles]],
    ['书架样式后加载', [bookmarkStyles, shelfStyles]],
  ])('%s时仍脱离排版流', (_, styles) => {
    for (const css of styles) {
      const style = document.createElement('style');
      style.textContent = css;
      document.head.append(style);
    }
    document.body.innerHTML = `<div class="shelf-display" data-v-shelf>
			<div class="bookshelf" data-v-shelf>
				<div class="cards-grid" data-v-shelf>
					<div class="shelf-books-grid" data-v-shelf>
						<div class="book-col" data-v-shelf>
							<a class="bookmark shelf-bookmark" data-v-shelf data-v-bookmark></a>
						</div>
					</div>
				</div>
			</div>
		</div>`;
    const bookmark = document.querySelector('.shelf-bookmark');
    if (!bookmark) throw new Error('缺少书签测试元素');
    expect(getComputedStyle(bookmark).position).toBe('absolute');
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

describe('Safari 书体补丁的主页作用域', () => {
  const homeStyles = componentStyles('BookshelfHome.vue', 'data-v-home');
  const bookStyles = componentStyles('Book3D.vue', 'data-v-book');

  it.each([
    ['主页样式后加载', [bookStyles, homeStyles], true],
    ['书体样式后加载', [homeStyles, bookStyles], true],
    ['未启用补丁且主页样式后加载', [bookStyles, homeStyles], false],
    ['未启用补丁且书体样式后加载', [homeStyles, bookStyles], false],
  ] as const)('%s时仅对命中的主页书体覆盖 transform', (_, styles, enabled) => {
    for (const css of styles) {
      const style = document.createElement('style');
      style.textContent = css;
      document.head.append(style);
    }
    document.body.innerHTML = `<div class="shelf-page ${enabled ? 'safari-book3d-workaround' : ''}" data-v-home>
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
