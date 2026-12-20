// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope, ref } from 'vue';
import type { ScrollStrategyFunction } from 'vuetify';

import {
  createDocumentScrollLockController,
  createMoelianScrollLockStrategy,
  DOCUMENT_SCROLL_LOCKED_CLASS,
  DOCUMENT_SCROLL_LOCKED_FALLBACK_CLASS,
  DOCUMENT_SCROLL_LOCKED_SCRIM_CLASS,
  isDocumentScrollLocked,
} from '~/lib/scroll-lock';
import { getLayoutViewportWidth } from '~/utils/viewport';

type ScrollStrategyData = Parameters<ScrollStrategyFunction>[0];
type ScrollStrategyProps = Parameters<ScrollStrategyFunction>[1];

const resetDocumentRoot = () => {
  document.documentElement.classList.remove(
    DOCUMENT_SCROLL_LOCKED_CLASS,
    DOCUMENT_SCROLL_LOCKED_SCRIM_CLASS,
    DOCUMENT_SCROLL_LOCKED_FALLBACK_CLASS,
  );
  document.documentElement.style.removeProperty('--moelian-scrollbar-gap');
  document.documentElement.style.position = '';
  document.body.innerHTML = '';
};

afterEach(() => {
  vi.restoreAllMocks();
  resetDocumentRoot();
});

const createTouchEvent = (
  type: 'touchstart' | 'touchmove',
  target: EventTarget,
  touchCount = 1,
) => {
  const event = new Event(type, { cancelable: true, bubbles: true });
  Object.defineProperty(event, 'touches', { value: { length: touchCount } });
  Object.defineProperty(event, 'composedPath', {
    value: () => {
      const path: Array<EventTarget> = [];
      let current: Node | null = target instanceof Node ? target : null;
      while (current) {
        path.push(current);
        current = current.parentNode;
      }
      return path;
    },
  });
  target.dispatchEvent(event);
  return event;
};

describe('scroll-lock 零抖动文档锁滚', () => {
  it('支持 scrollbar-gutter 时仅切换锁滚类，不设 position: fixed 且不注入补偿偏移', () => {
    const controller = createDocumentScrollLockController({
      window,
      document,
      supportsScrollbarGutter: () => true,
      isIosWebKit: () => false,
    });

    expect(isDocumentScrollLocked(document)).toBe(false);
    const release = controller.acquire();

    expect(isDocumentScrollLocked(document)).toBe(true);
    expect(controller.getActiveCount()).toBe(1);
    expect(document.documentElement.classList.contains(DOCUMENT_SCROLL_LOCKED_CLASS)).toBe(true);
    expect(document.documentElement.classList.contains(DOCUMENT_SCROLL_LOCKED_SCRIM_CLASS)).toBe(
      true,
    );
    expect(document.documentElement.classList.contains(DOCUMENT_SCROLL_LOCKED_FALLBACK_CLASS)).toBe(
      false,
    );
    expect(document.documentElement.style.position).toBe('');
    expect(document.documentElement.style.getPropertyValue('--moelian-scrollbar-gap')).toBe('');

    release();
    // 重复释放保持幂等，不破坏计数与类名状态。
    release();
    expect(isDocumentScrollLocked(document)).toBe(false);
    expect(controller.getActiveCount()).toBe(0);
    expect(document.documentElement.classList.contains(DOCUMENT_SCROLL_LOCKED_SCRIM_CLASS)).toBe(
      false,
    );
  });

  it('嵌套弹窗按引用计数管理，乱序关闭与 scrim 组合切换不提前解锁', () => {
    const controller = createDocumentScrollLockController({
      window,
      document,
      supportsScrollbarGutter: () => true,
      isIosWebKit: () => false,
    });

    const releaseOuter = controller.acquire({ hasScrim: true });
    const releaseInner = controller.acquire({ hasScrim: false });

    expect(controller.getActiveCount()).toBe(2);
    expect(document.documentElement.classList.contains(DOCUMENT_SCROLL_LOCKED_SCRIM_CLASS)).toBe(
      true,
    );

    releaseOuter();
    expect(controller.getActiveCount()).toBe(1);
    expect(isDocumentScrollLocked(document)).toBe(true);
    expect(document.documentElement.classList.contains(DOCUMENT_SCROLL_LOCKED_SCRIM_CLASS)).toBe(
      false,
    );

    releaseInner();
    expect(controller.getActiveCount()).toBe(0);
    expect(isDocumentScrollLocked(document)).toBe(false);
  });

  it('不支持 scrollbar-gutter 时自动降级测量滚动条宽度并在解锁后彻底清理', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440);
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1425);

    const controller = createDocumentScrollLockController({
      window,
      document,
      supportsScrollbarGutter: () => false,
      isIosWebKit: () => false,
    });

    const release = controller.acquire();
    expect(document.documentElement.classList.contains(DOCUMENT_SCROLL_LOCKED_FALLBACK_CLASS)).toBe(
      true,
    );
    expect(document.documentElement.style.getPropertyValue('--moelian-scrollbar-gap')).toBe('15px');

    release();
    expect(document.documentElement.classList.contains(DOCUMENT_SCROLL_LOCKED_FALLBACK_CLASS)).toBe(
      false,
    );
    expect(document.documentElement.style.getPropertyValue('--moelian-scrollbar-gap')).toBe('');
  });

  it('getLayoutViewportWidth 在 Blink clientWidth 包含槽位时取 offsetWidth 较小值', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440);
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1440);
    vi.spyOn(document.documentElement, 'offsetWidth', 'get').mockReturnValue(1425);
    expect(getLayoutViewportWidth(window, document)).toBe(1425);
  });

  it('iOS WebKit 锁滚期间拦截背景与未溢出容器 touchmove，放行可滚弹窗、缩放、滑块与裁剪区', () => {
    const controller = createDocumentScrollLockController({
      window,
      document,
      supportsScrollbarGutter: () => true,
      isIosWebKit: () => true,
    });

    const backdrop = document.createElement('div');
    const scrollableOverflow = document.createElement('div');
    scrollableOverflow.style.overflowY = 'auto';
    Object.defineProperty(scrollableOverflow, 'scrollHeight', { value: 600 });
    Object.defineProperty(scrollableOverflow, 'clientHeight', { value: 300 });
    Object.defineProperty(scrollableOverflow, 'scrollWidth', { value: 300 });
    Object.defineProperty(scrollableOverflow, 'clientWidth', { value: 300 });
    const innerText = document.createElement('p');
    scrollableOverflow.append(innerText);

    const scrollableFlat = document.createElement('div');
    scrollableFlat.style.overflowY = 'auto';
    Object.defineProperty(scrollableFlat, 'scrollHeight', { value: 200 });
    Object.defineProperty(scrollableFlat, 'clientHeight', { value: 200 });
    Object.defineProperty(scrollableFlat, 'scrollWidth', { value: 300 });
    Object.defineProperty(scrollableFlat, 'clientWidth', { value: 300 });

    const slider = document.createElement('input');
    slider.type = 'range';

    const cropper = document.createElement('div');
    cropper.className = 'vue-advanced-cropper';
    const cropperChild = document.createElement('div');
    cropper.append(cropperChild);

    document.body.append(backdrop, scrollableOverflow, scrollableFlat, slider, cropper);

    const release = controller.acquire();

    createTouchEvent('touchstart', backdrop);
    expect(createTouchEvent('touchmove', backdrop).defaultPrevented).toBe(true);

    // 双指缩放始终放行。
    expect(createTouchEvent('touchmove', backdrop, 2).defaultPrevented).toBe(false);

    // 弹窗内真实可滚动区域放行。
    createTouchEvent('touchstart', innerText);
    expect(createTouchEvent('touchmove', innerText).defaultPrevented).toBe(false);

    // 未实际溢出的 overflow-y: auto 容器须拦截防 iOS 穿透。
    createTouchEvent('touchstart', scrollableFlat);
    expect(createTouchEvent('touchmove', scrollableFlat).defaultPrevented).toBe(true);

    // 滑块与头像裁剪区放行原生手势。
    createTouchEvent('touchstart', slider);
    expect(createTouchEvent('touchmove', slider).defaultPrevented).toBe(false);
    createTouchEvent('touchstart', cropperChild);
    expect(createTouchEvent('touchmove', cropperChild).defaultPrevented).toBe(false);

    release();
    // 解锁后不再拦截任何 touchmove。
    createTouchEvent('touchstart', backdrop);
    expect(createTouchEvent('touchmove', backdrop).defaultPrevented).toBe(false);
  });

  it('Vuetify 策略随 effectScope 自动锁滚释放，并独立处理 contained 容器', () => {
    const controller = createDocumentScrollLockController({
      window,
      document,
      supportsScrollbarGutter: () => true,
      isIosWebKit: () => false,
    });
    const strategy = createMoelianScrollLockStrategy(controller);

    const rootEl = document.createElement('div');
    document.body.append(rootEl);
    const data: ScrollStrategyData = {
      root: ref(rootEl),
      contentEl: ref(undefined),
      targetEl: ref(undefined),
      target: ref(undefined),
      isActive: ref(true),
      updateLocation: ref(undefined),
    };

    const docScope = effectScope();
    const noScrimProps: ScrollStrategyProps & { scrim: boolean } = {
      contained: false,
      scrollStrategy: strategy,
      scrim: false,
    };
    docScope.run(() => {
      strategy(data, noScrimProps, docScope);
    });
    expect(isDocumentScrollLocked(document)).toBe(true);
    expect(document.documentElement.classList.contains(DOCUMENT_SCROLL_LOCKED_SCRIM_CLASS)).toBe(
      false,
    );
    docScope.stop();
    expect(isDocumentScrollLocked(document)).toBe(false);

    const panel = document.createElement('div');
    panel.style.overflowY = 'auto';
    Object.defineProperty(rootEl, 'offsetParent', { value: panel, configurable: true });
    const containedScope = effectScope();
    containedScope.run(() => {
      strategy(data, { contained: true, scrollStrategy: strategy }, containedScope);
    });
    expect(isDocumentScrollLocked(document)).toBe(false);
    expect(panel.style.overflowY).toBe('hidden');
    containedScope.stop();
    expect(panel.style.overflowY).toBe('auto');
  });
});
