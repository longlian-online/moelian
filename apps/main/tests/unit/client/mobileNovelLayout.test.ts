// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';
import { compileStyle, parse } from 'vue/compiler-sfc';

const NOVEL_COMPONENTS_DIR = resolve(import.meta.dirname, '../../../app/components/novel');

const componentStyles = (file: string, id: string) => {
  const source = readFileSync(resolve(NOVEL_COMPONENTS_DIR, file), 'utf8');
  return parse(source)
    .descriptor.styles.map(
      (style) => compileStyle({ source: style.content, filename: file, id, scoped: true }).code,
    )
    .join('\n');
};

const mobileReaderStyles = componentStyles('MobileNovelReader.vue', 'data-v-mobile-reader');
const readingContentStyles = componentStyles('NovelReadingContent.vue', 'data-v-novel-content');
const selectionShareStyles = componentStyles('NovelSelectionShare.vue', 'data-v-novel-share');

afterEach(() => {
  document.head.innerHTML = '';
  document.body.innerHTML = '';
});

describe('移动端小说阅读页横轴约束与断行', () => {
  it('锁定滚动容器横轴并为正文长串启用 anywhere 断行', () => {
    for (const css of [mobileReaderStyles, readingContentStyles, selectionShareStyles]) {
      const style = document.createElement('style');
      style.textContent = css;
      document.head.append(style);
    }

    document.body.innerHTML = `<div class="mobile-reader" data-v-mobile-reader>
      <div class="mobile-reader-scroll" data-v-mobile-reader>
        <div class="mobile-reader-sheet" data-v-mobile-reader>
          <div class="novel-selection-share" data-v-novel-share>
            <div class="content-box novel-content--mobile" data-v-novel-content>
              <div class="novel-reading-block" data-v-novel-content>
                <p class="my-content" data-v-novel-content>
                  <span data-v-novel-content>https://example.com/very-long-unbroken-segment-for-mobile-reader-overflow-check</span>
                </p>
              </div>
              <div class="lily-label-container" data-v-novel-content>
                <span class="lily-text" data-v-novel-content>Illustration-Label-Without-Spaces</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>`;

    const reader = document.querySelector('.mobile-reader');
    const scroller = document.querySelector('.mobile-reader-scroll');
    const sheet = document.querySelector('.mobile-reader-sheet');
    const share = document.querySelector('.novel-selection-share');
    const contentBox = document.querySelector('.content-box');
    const block = document.querySelector('.novel-reading-block');
    const paragraph = document.querySelector('.my-content');
    const label = document.querySelector('.lily-text');
    if (!reader || !scroller || !sheet || !share || !contentBox || !block || !paragraph || !label) {
      throw new Error('缺少移动端小说阅读器测试元素');
    }

    expect(getComputedStyle(reader).overflow).toBe('hidden');
    expect(getComputedStyle(reader).maxWidth).toBe('100%');

    const scrollerStyle = getComputedStyle(scroller);
    expect(scrollerStyle.overflowX).toBe('hidden');
    expect(scrollerStyle.overflowY).toBe('auto');
    expect(scrollerStyle.overscrollBehaviorX).toBe('none');
    expect(scrollerStyle.minWidth).toBe('0');

    expect(getComputedStyle(sheet).maxWidth).toBe('100%');
    expect(getComputedStyle(share).maxWidth).toBe('100%');
    expect(getComputedStyle(contentBox).maxWidth).toBe('100%');
    expect(getComputedStyle(block).maxWidth).toBe('100%');

    const paragraphStyle = getComputedStyle(paragraph);
    expect(paragraphStyle.overflowWrap).toBe('anywhere');
    expect(paragraphStyle.maxWidth).toBe('100%');
    expect(paragraphStyle.marginBottom).toBe('24px');
    expect(getComputedStyle(label).overflowWrap).toBe('anywhere');

    const contentSource = readFileSync(
      resolve(NOVEL_COMPONENTS_DIR, 'NovelReadingContent.vue'),
      'utf8',
    );
    const contentTemplate = parse(contentSource).descriptor.template?.content ?? '';
    expect(contentTemplate).not.toContain('<br');
    expect(contentTemplate).toContain('<NovelIllustrationImage');
    expect(contentTemplate).not.toContain('<VImg');
    expect(contentTemplate).not.toContain('<v-img');
    expect(contentTemplate).not.toContain('<VSkeletonLoader');
    expect(contentTemplate).not.toContain('<v-skeleton-loader');
  });
});
