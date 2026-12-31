// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, h, ref } from 'vue';

import { useMangaPageNavigation } from '~/composables/useMangaPageNavigation';
import { useMangaReaderControls } from '~/composables/useMangaReaderControls';

let dispose: (() => void) | undefined;
const tapElement = (el: HTMLElement, x: number) => {
  el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: x }));
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x }));
};
afterEach(() => {
  dispose?.();
  vi.restoreAllMocks();
});

describe('漫画菜单与滚动导航', () => {
  it.each(['click', 'keyboard'] as const)('%s 到首尾页时触发与滑动相同的边界提示', (input) => {
    const index = ref(0);
    const count = ref(2);
    const rtl = ref(false);
    const boundary = vi.fn<(edge: 'start' | 'end') => void>();
    const host = document.createElement('div');
    document.body.append(host);
    const app = createApp({
      setup() {
        const { handleClick } = useMangaPageNavigation(index, count, rtl, boundary);
        return () => h('div', { onClick: handleClick });
      },
    });
    app.mount(host);
    dispose = () => {
      app.unmount();
      host.remove();
    };
    const page = host.firstElementChild;
    if (!page) throw new Error('expected page element');
    vi.spyOn(page, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 300, 500));
    const turn = (side: 'left' | 'right') => {
      page.dispatchEvent(
        input === 'click'
          ? new MouseEvent('click', { bubbles: true, clientX: side === 'left' ? 120 : 380 })
          : new KeyboardEvent('keydown', {
              bubbles: true,
              key: side === 'left' ? 'ArrowLeft' : 'ArrowRight',
            }),
      );
    };

    turn('left');
    expect(boundary).toHaveBeenLastCalledWith('start');
    expect(index.value).toBe(0);
    boundary.mockClear();
    turn('right');
    expect(index.value).toBe(1);
    expect(boundary).not.toHaveBeenCalled();
    turn('right');
    expect(boundary).toHaveBeenLastCalledWith('end');
    expect(index.value).toBe(1);

    rtl.value = true;
    boundary.mockClear();
    turn('left');
    expect(boundary).toHaveBeenLastCalledWith('end');
    turn('right');
    expect(index.value).toBe(0);
    turn('right');
    expect(boundary).toHaveBeenLastCalledWith('start');

    count.value = 0;
    boundary.mockClear();
    turn('left');
    turn('right');
    expect(boundary).not.toHaveBeenCalled();
  });

  it('中间打开菜单，两侧按当前点击位置翻页，章首章末停住', () => {
    const sheet = ref(false);
    const vertical = ref(false);
    const index = ref(0);
    const rtl = ref(false);
    const host = document.createElement('div');
    document.body.append(host);
    const app = createApp({
      setup() {
        useMangaReaderControls(sheet, vertical);
        const { handleClick } = useMangaPageNavigation(index, ref(2), rtl);
        return () =>
          h('main', { class: 'v-main' }, [
            h('div', { class: 'manga-page-window', onClick: handleClick }, [h('img')]),
          ]);
      },
    });
    app.mount(host);
    dispose = () => {
      app.unmount();
      host.remove();
    };
    const page = host.querySelector<HTMLElement>('.manga-page-window');
    if (!page) throw new Error('expected manga page window');
    vi.spyOn(page, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 300, 500));
    const image = page.querySelector('img');
    if (!image) throw new Error('expected page image');
    const tap = (x: number, start = x) => {
      image.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: start }));
      image.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x }));
    };

    tap(120);
    expect(index.value).toBe(0);
    tap(250);
    expect(sheet.value).toBe(true);
    tap(250);
    expect(sheet.value).toBe(false);
    tap(380, 250);
    expect(index.value).toBe(0);
    tap(380);
    tap(380);
    expect(index.value).toBe(1);
    rtl.value = true;
    tap(380);
    expect(index.value).toBe(0);
    tap(120);
    expect(index.value).toBe(1);
    vertical.value = true;
    tap(380);
    expect(sheet.value).toBe(true);
    expect(index.value).toBe(1);
  });

  it('越过首尾页的滑动报告边界，并遵循日漫翻页方向', () => {
    const index = ref(0);
    const rtl = ref(false);
    const boundary = vi.fn<(edge: 'start' | 'end') => void>();
    let navigation: ReturnType<typeof useMangaPageNavigation> | undefined;
    const app = createApp({
      setup() {
        navigation = useMangaPageNavigation(index, ref(2), rtl, boundary);
        return () => h('div');
      },
    });
    app.mount(document.createElement('div'));
    dispose = () => app.unmount();

    if (!navigation) throw new Error('expected navigation to be initialized');
    const swipe = navigation.touchOptions;
    swipe.right();
    expect(boundary).toHaveBeenLastCalledWith('start');
    expect(index.value).toBe(0);
    swipe.left();
    expect(index.value).toBe(1);
    swipe.left();
    expect(boundary).toHaveBeenLastCalledWith('end');
    expect(index.value).toBe(1);

    rtl.value = true;
    swipe.right();
    expect(boundary).toHaveBeenLastCalledWith('end');
    swipe.left();
    expect(index.value).toBe(0);
    swipe.left();
    expect(boundary).toHaveBeenLastCalledWith('start');
  });

  it('菜单打开时不被滚动关闭，收起后继续按滚动方向切换导航', () => {
    let y = 100;
    vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0);
      return 0;
    });
    vi.stubGlobal('requestAnimationFrame', window.requestAnimationFrame);
    const sheet = ref(true);
    const navbar = ref(true);
    const app = createApp({
      setup() {
        useMangaReaderControls(sheet, ref(true), navbar);
        return () => h('div');
      },
    });
    app.mount(document.createElement('div'));
    dispose = () => {
      app.unmount();
      vi.unstubAllGlobals();
    };
    const scroll = (value: number) => {
      y = value;
      window.dispatchEvent(new Event('scroll'));
    };
    scroll(200);
    expect(sheet.value).toBe(true);
    expect(navbar.value).toBe(true);
    sheet.value = false;
    scroll(230);
    expect(navbar.value).toBe(false);
    scroll(200);
    expect(navbar.value).toBe(true);
    expect(sheet.value).toBe(false);
  });

  it('点击章末衔接卡片与分类提示区域不误触阅读菜单或左右翻页', () => {
    const sheet = ref(false);
    const vertical = ref(false);
    const index = ref(1);
    const rtl = ref(false);
    const boundary = vi.fn<(edge: 'start' | 'end') => void>();
    const host = document.createElement('div');
    document.body.append(host);
    const app = createApp({
      setup() {
        useMangaReaderControls(sheet, vertical);
        const { handleClick } = useMangaPageNavigation(index, ref(2), rtl, boundary);
        return () =>
          h('main', { class: 'v-main' }, [
            h('div', { class: 'manga-page-window', onClick: handleClick }, [
              h('section', { class: 'reader-chapter-end' }, [h('p', '章末状态')]),
              h('section', { class: 'reader-classification-prompt' }, [h('span', '分类补充')]),
            ]),
          ]);
      },
    });
    app.mount(host);
    dispose = () => {
      app.unmount();
      host.remove();
    };

    const page = host.querySelector<HTMLElement>('.manga-page-window');
    const chapterEndText = host.querySelector<HTMLElement>('.reader-chapter-end p');
    const promptText = host.querySelector<HTMLElement>('.reader-classification-prompt span');
    if (!page || !chapterEndText || !promptText) throw new Error('expected chapter end elements');
    vi.spyOn(page, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 300, 500));

    // 横向模式点击章末卡片的左/中/右区均不翻页也不开菜单
    tapElement(chapterEndText, 120);
    tapElement(chapterEndText, 250);
    tapElement(chapterEndText, 380);
    tapElement(promptText, 120);
    expect(sheet.value).toBe(false);
    expect(index.value).toBe(1);
    expect(boundary).not.toHaveBeenCalled();

    // 纵向模式点击章末卡片同样不误触菜单
    vertical.value = true;
    tapElement(chapterEndText, 250);
    tapElement(promptText, 250);
    expect(sheet.value).toBe(false);
  });
});
