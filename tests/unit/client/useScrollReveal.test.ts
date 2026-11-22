// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, ref } from 'vue';

import { useScrollReveal } from '~/composables/useScrollReveal';

let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

describe('阅读控制栏滚动显隐', () => {
  it('下滚隐藏、往回滚显示，点按显示后仍能下滚收起', () => {
    let y = 0;
    const bottomVisible = ref(true);
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
    let visible: ReturnType<typeof useScrollReveal>;
    const app = createApp({
      setup() {
        visible = useScrollReveal(false, {
          onDirection: (show) => {
            bottomVisible.value = show;
          },
        });
        return () => h('div');
      },
    });
    const host = document.createElement('div');
    document.body.append(host);
    app.mount(host);
    dispose = () => app.unmount();
    const scroll = (next: number) => {
      y = next;
      window.dispatchEvent(new Event('scroll'));
    };
    expect(bottomVisible.value).toBe(true);
    scroll(200);
    expect(bottomVisible.value).toBe(false);
    expect(visible!.value).toBe(false);
    scroll(196);
    expect(visible!.value).toBe(false);
    scroll(192);
    expect(bottomVisible.value).toBe(true);
    expect(visible!.value).toBe(true);
    scroll(182);
    expect(visible!.value).toBe(true);
    scroll(205);
    expect(visible!.value).toBe(false);
    visible!.value = true;
    scroll(230);
    expect(visible!.value).toBe(false);
  });

  it('忽略阅读区恢复进度产生的滚动，并从恢复位置累计用户滚动', () => {
    const area = document.createElement('div');
    const paused = ref(true);
    let visible: ReturnType<typeof useScrollReveal>;
    const app = createApp({
      setup() {
        visible = useScrollReveal(false, { scrollElement: area, paused });
        return () => h('div');
      },
    });
    app.mount(document.createElement('div'));
    dispose = () => app.unmount();
    const scroll = (top: number) => {
      area.scrollTop = top;
      area.dispatchEvent(new Event('scroll'));
    };
    scroll(200);
    scroll(100);
    expect(visible!.value).toBe(false);
    paused.value = false;
    scroll(96);
    expect(visible!.value).toBe(false);
    scroll(92);
    expect(visible!.value).toBe(true);
  });

  it('卸载后不再响应滚动', () => {
    let y = 100;
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
    let visible: ReturnType<typeof useScrollReveal>;
    const app = createApp({
      setup() {
        visible = useScrollReveal();
        return () => h('div');
      },
    });
    app.mount(document.createElement('div'));
    app.unmount();
    y = 50;
    window.dispatchEvent(new Event('scroll'));
    expect(visible!.value).toBe(false);
  });
  it('导航在顶部或搜索展开时保持显示，关闭搜索后继续按滚动方向切换', () => {
    let y = 100;
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
    const searching = ref(false);
    let visible: ReturnType<typeof useScrollReveal>;
    const app = createApp({
      setup() {
        visible = useScrollReveal(true, {
          showAtTop: 64,
          alwaysVisible: searching,
        });
        return () => h('div');
      },
    });
    app.mount(document.createElement('div'));
    dispose = () => app.unmount();
    const scroll = (value: number) => {
      y = value;
      window.dispatchEvent(new Event('scroll'));
    };
    scroll(200);
    expect(visible!.value).toBe(false);
    scroll(10);
    expect(visible!.value).toBe(true);
    searching.value = true;
    scroll(300);
    expect(visible!.value).toBe(true);
    searching.value = false;
    scroll(320);
    expect(visible!.value).toBe(false);
  });
});
