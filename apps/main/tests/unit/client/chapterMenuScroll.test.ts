// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  getCenteredVirtualScrollIndex,
  scrollActiveChapterIntoView,
} from '~/utils/chapterMenuScroll';

const mockMetrics = (
  element: HTMLElement,
  metrics: Partial<{
    clientHeight: number;
    scrollHeight: number;
    offsetTop: number;
    offsetHeight: number;
    offsetParent: Element | null;
  }>,
) => {
  for (const [key, value] of Object.entries(metrics)) {
    Object.defineProperty(element, key, {
      configurable: true,
      get: () => value,
    });
  }
};

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('章节列表自动定位到当前章节', () => {
  it('将位于可见区域外的当前章节居中滚动到视口内', () => {
    const container = document.createElement('div');
    const activeItem = document.createElement('a');
    container.append(activeItem);
    document.body.append(container);

    // 模拟 20 话（每项 48px，共 960px），视口高 360px，第 7 话位于 528px（第 12 项）。
    mockMetrics(container, { clientHeight: 360, scrollHeight: 960 });
    mockMetrics(activeItem, { offsetTop: 528, offsetHeight: 48, offsetParent: container });

    const scrolled = scrollActiveChapterIntoView(container, activeItem);
    expect(scrolled).toBe(true);
    // 528 - (360 - 48) / 2 = 372
    expect(container.scrollTop).toBe(372);
  });

  it('首尾章节会正确钳制在滚动范围边界内', () => {
    const container = document.createElement('div');
    const firstItem = document.createElement('a');
    const lastItem = document.createElement('a');
    container.append(firstItem, lastItem);
    document.body.append(container);

    mockMetrics(container, { clientHeight: 360, scrollHeight: 960 });
    mockMetrics(firstItem, { offsetTop: 0, offsetHeight: 48, offsetParent: container });
    mockMetrics(lastItem, { offsetTop: 912, offsetHeight: 48, offsetParent: container });

    container.scrollTop = 200;
    scrollActiveChapterIntoView(container, firstItem);
    expect(container.scrollTop).toBe(0);

    scrollActiveChapterIntoView(container, lastItem);
    expect(container.scrollTop).toBe(600);
  });

  it('列表无需滚动时归零并返回 false', () => {
    const container = document.createElement('div');
    const activeItem = document.createElement('a');
    container.append(activeItem);
    document.body.append(container);

    mockMetrics(container, { clientHeight: 360, scrollHeight: 240 });
    mockMetrics(activeItem, { offsetTop: 96, offsetHeight: 48, offsetParent: container });

    container.scrollTop = 20;
    expect(scrollActiveChapterIntoView(container, activeItem)).toBe(false);
    expect(container.scrollTop).toBe(0);
  });

  it('容器不是 offsetParent 时回退到几何坐标计算', () => {
    const container = document.createElement('div');
    const activeItem = document.createElement('a');
    container.append(activeItem);
    document.body.append(container);

    mockMetrics(container, { clientHeight: 300, scrollHeight: 900 });
    mockMetrics(activeItem, { offsetTop: 0, offsetHeight: 50, offsetParent: document.body });
    container.scrollTop = 100;
    vi.spyOn(container, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 320, 300));
    vi.spyOn(activeItem, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 500, 320, 50));

    // offsetTop = 100 + (500 - 100) = 500；target = 500 - (300 - 50) / 2 = 375
    expect(scrollActiveChapterIntoView(container, activeItem)).toBe(true);
    expect(container.scrollTop).toBe(375);
  });

  it('列表自身不溢出时回退到可滚动的父级浮层容器', () => {
    const overlay = document.createElement('div');
    overlay.style.overflowY = 'auto';
    const list = document.createElement('div');
    const activeItem = document.createElement('a');
    list.append(activeItem);
    overlay.append(list);
    document.body.append(overlay);

    mockMetrics(overlay, { clientHeight: 320, scrollHeight: 800 });
    mockMetrics(list, { clientHeight: 800, scrollHeight: 800 });
    mockMetrics(activeItem, { offsetTop: 480, offsetHeight: 40, offsetParent: overlay });

    expect(scrollActiveChapterIntoView(list, activeItem)).toBe(true);
    // 480 - (320 - 40) / 2 = 340
    expect(overlay.scrollTop).toBe(340);
  });

  it('虚拟滚动目录按可视条数计算居中起始索引', () => {
    // 420 / 52 = 8 条可见，前导 3 条
    expect(getCenteredVirtualScrollIndex(7, 420, 52)).toBe(4);
    expect(getCenteredVirtualScrollIndex(2, 420, 52)).toBe(0);
    expect(getCenteredVirtualScrollIndex(0, 420, 52)).toBe(0);
    expect(getCenteredVirtualScrollIndex(-1, 420, 52)).toBe(0);
  });
});
