// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, ref } from 'vue';

import { useScrollReveal } from '~/composables/useScrollReveal';

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.restoreAllMocks();
  document.documentElement.classList.remove('v-overlay-scroll-blocked');
  document.body.innerHTML = '';
});

const mountScrollReveal = (init: () => ReturnType<typeof useScrollReveal>, mountToBody = false) => {
  let visible: ReturnType<typeof useScrollReveal> | undefined;
  const app = createApp({
    setup() {
      visible = init();
      return () => h('div');
    },
  });
  const host = document.createElement('div');
  if (mountToBody) document.body.append(host);
  app.mount(host);
  if (!visible) throw new Error('expected useScrollReveal to initialize');
  return { visible, unmount: () => app.unmount() };
};

describe('阅读控制栏滚动显隐', () => {
  it('下滚隐藏、往回滚显示，点按显示后仍能下滚收起', () => {
    let y = 0;
    const bottomVisible = ref(true);
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
    const { visible, unmount } = mountScrollReveal(
      () =>
        useScrollReveal(false, {
          onDirection: (show) => {
            bottomVisible.value = show;
          },
        }),
      true,
    );
    dispose = unmount;
    const scroll = (next: number) => {
      y = next;
      window.dispatchEvent(new Event('scroll'));
    };
    expect(bottomVisible.value).toBe(true);
    scroll(200);
    expect(bottomVisible.value).toBe(false);
    expect(visible.value).toBe(false);
    scroll(196);
    expect(visible.value).toBe(false);
    scroll(192);
    expect(bottomVisible.value).toBe(true);
    expect(visible.value).toBe(true);
    scroll(182);
    expect(visible.value).toBe(true);
    scroll(205);
    expect(visible.value).toBe(false);
    visible.value = true;
    scroll(230);
    expect(visible.value).toBe(false);
  });

  it('忽略阅读区恢复进度产生的滚动，并从恢复位置累计用户滚动', () => {
    const area = document.createElement('div');
    const paused = ref(true);
    const { visible, unmount } = mountScrollReveal(() =>
      useScrollReveal(false, { scrollElement: area, paused }),
    );
    dispose = unmount;
    const scroll = (top: number) => {
      area.scrollTop = top;
      area.dispatchEvent(new Event('scroll'));
    };
    scroll(200);
    scroll(100);
    expect(visible.value).toBe(false);
    paused.value = false;
    scroll(96);
    expect(visible.value).toBe(false);
    scroll(92);
    expect(visible.value).toBe(true);
  });

  it('卸载后不再响应滚动', () => {
    let y = 100;
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
    const { visible, unmount } = mountScrollReveal(() => useScrollReveal());
    unmount();
    y = 50;
    window.dispatchEvent(new Event('scroll'));
    expect(visible.value).toBe(false);
  });
  it('导航在顶部或搜索展开时保持显示，关闭搜索后继续按滚动方向切换', () => {
    let y = 100;
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
    const searching = ref(false);
    const { visible, unmount } = mountScrollReveal(() =>
      useScrollReveal(true, {
        showAtTop: 64,
        alwaysVisible: searching,
      }),
    );
    dispose = unmount;
    const scroll = (value: number) => {
      y = value;
      window.dispatchEvent(new Event('scroll'));
    };
    scroll(200);
    expect(visible.value).toBe(false);
    scroll(10);
    expect(visible.value).toBe(true);
    searching.value = true;
    scroll(300);
    expect(visible.value).toBe(true);
    searching.value = false;
    scroll(320);
    expect(visible.value).toBe(false);
  });

  it('Vuetify 滚动锁将 scrollY 临时归零并恢复时，不误弹出已隐藏顶栏也不误隐藏已显示顶栏', () => {
    let y = 0;
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
    const { visible, unmount } = mountScrollReveal(
      () => useScrollReveal(true, { showAtTop: 56 }),
      true,
    );
    dispose = unmount;
    const scroll = (next: number) => {
      y = next;
      window.dispatchEvent(new Event('scroll'));
    };

    // 下滚隐藏顶栏后打开浮层：scrollY 归零与关闭恢复均保持隐藏。
    scroll(480);
    expect(visible.value).toBe(false);
    document.documentElement.classList.add('v-overlay-scroll-blocked');
    scroll(0);
    expect(visible.value).toBe(false);
    document.documentElement.classList.remove('v-overlay-scroll-blocked');
    scroll(480);
    expect(visible.value).toBe(false);

    // 上滚恢复顶栏后再打开并关闭浮层：全程保持显示。
    scroll(440);
    expect(visible.value).toBe(true);
    document.documentElement.classList.add('v-overlay-scroll-blocked');
    scroll(0);
    expect(visible.value).toBe(true);
    document.documentElement.classList.remove('v-overlay-scroll-blocked');
    scroll(440);
    expect(visible.value).toBe(true);
  });
});
