// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, ref } from 'vue';

import { ContentType, LengthType, SerialStatus } from '@moelian/contracts/common';
import type { PublicFeaturedItem } from '@moelian/contracts/public';
import HomeFeaturedDesktop from '~/components/home/HomeFeaturedDesktop.vue';

vi.mock('#app/composables/state', async () => {
  const vue = await import('vue');
  return {
    useState: (_key: string, init?: () => unknown) => vue.ref(init ? init() : undefined),
  };
});

const navigateSpy = vi.fn<(to: string | undefined) => void>();

vi.mock('#app/components/nuxt-link', async () => {
  const vue = await import('vue');
  return {
    default: vue.defineComponent({
      name: 'NuxtLink',
      props: { to: { type: String, default: undefined } },
      setup(props, { slots, attrs }) {
        return () =>
          vue.h(
            'a',
            {
              ...attrs,
              href: props.to,
              onClick: (event: MouseEvent) => {
                if (!event.defaultPrevented) {
                  navigateSpy(props.to);
                }
              },
            },
            slots.default?.(),
          );
      },
    }),
    createNuxtLinkVNode: vue.createVNode,
    createNuxtLinkBlock: vue.createBlock,
  };
});

let cleanupApp: (() => void) | undefined;

const createMediaList = (matches: boolean) => ({
  matches,
  addEventListener: vi.fn<() => void>(),
  removeEventListener: vi.fn<() => void>(),
});

const createItem = (id: number): PublicFeaturedItem => ({
  work: {
    id,
    title: `精选作品 ${id}`,
    coverUrl: null,
    author: '作者',
    group: null,
    contentType: ContentType.Manga,
    lengthType: LengthType.Long,
    serialStatus: SerialStatus.Serializing,
    description: '简介',
    tags: [],
    publishedChapterCount: 3,
    lastChapterSortOrder: 3,
    lastChapterPublishedAt: '2026-12-28T10:00:00.000Z',
  },
  firstChapterId: id * 10,
  headline: '推荐语',
  curator: { nickname: '编辑', avatarUrl: null },
});

afterEach(() => {
  cleanupApp?.();
  cleanupApp = undefined;
  document.body.innerHTML = '';
  navigateSpy.mockReset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('HomeFeaturedDesktop 拖拽边界与链接激活', () => {
  it('拖出舞台外在 window 松手后立即复位拖拽态并切换轮播，且不误拦后续激活', async () => {
    const rafQueue: Array<FrameRequestCallback> = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);

    const activeIndex = ref(0);
    const items = [createItem(1), createItem(2), createItem(3)];

    const app = createApp(
      defineComponent({
        setup() {
          return () =>
            h(HomeFeaturedDesktop, {
              items,
              activeIndex: activeIndex.value,
              'onUpdate:activeIndex': (next: number) => {
                activeIndex.value = next;
              },
            });
        },
      }),
    );

    const host = document.createElement('div');
    document.body.append(host);
    app.mount(host);
    cleanupApp = () => app.unmount();
    await nextTick();

    const stage = host.querySelector<HTMLElement>('.featured-stage');
    if (!stage) throw new Error('缺少精选舞台元素');

    // 在舞台内按下并拖动，随后在 window 级别释放（模拟鼠标拖出舞台外松手）。
    stage.dispatchEvent(new PointerEvent('pointerdown', { button: 0, clientX: 300 }));
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 220 }));
    await nextTick();
    expect(stage.classList.contains('is-dragging')).toBe(true);
    expect(stage.style.getPropertyValue('--featured-drag-x')).not.toBe('0px');

    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 220 }));
    await nextTick();
    expect(stage.classList.contains('is-dragging')).toBe(false);
    expect(stage.style.getPropertyValue('--featured-drag-x')).toBe('0px');
    expect(activeIndex.value).toBe(1);

    // 下一帧清理 pointerDragged 后，新的点击激活中心封面应触发阅读导航。
    for (const cb of rafQueue.splice(0)) {
      cb(performance.now());
    }
    const centerLink = host.querySelector<HTMLAnchorElement>(
      '.featured-poster--active .featured-poster__hit',
    );
    if (!centerLink) throw new Error('缺少中心精选链接');
    const clickEvent = new MouseEvent('click', { cancelable: true, bubbles: true });
    centerLink.dispatchEvent(clickEvent);
    expect(clickEvent.defaultPrevented).toBe(false);
    expect(navigateSpy).toHaveBeenCalledTimes(1);
    expect(navigateSpy).toHaveBeenCalledWith(centerLink.getAttribute('href'));
  });

  it('点击非中心精选卡片仅将其切换至正中，不触发阅读页跳转', async () => {
    const activeIndex = ref(0);
    const items = [createItem(1), createItem(2), createItem(3), createItem(4), createItem(5)];

    const app = createApp(
      defineComponent({
        setup() {
          return () =>
            h(HomeFeaturedDesktop, {
              items,
              activeIndex: activeIndex.value,
              'onUpdate:activeIndex': (next: number) => {
                activeIndex.value = next;
              },
            });
        },
      }),
    );

    const host = document.createElement('div');
    document.body.append(host);
    app.mount(host);
    cleanupApp = () => app.unmount();
    await nextTick();

    const nextSideButton = host.querySelector<HTMLButtonElement>(
      '.featured-slot.is-next .featured-poster__hit',
    );
    const farNextSideButton = host.querySelector<HTMLButtonElement>(
      '.featured-slot.is-far-next .featured-poster__hit',
    );
    if (!nextSideButton || !farNextSideButton) throw new Error('缺少两侧精选切换按钮');

    // 非中心卡片渲染为原生 button（非 NuxtLink/a），绝不会误触发阅读页导航。
    expect(nextSideButton.tagName).toBe('BUTTON');
    expect(farNextSideButton.tagName).toBe('BUTTON');

    nextSideButton.dispatchEvent(new MouseEvent('click', { cancelable: true, bubbles: true }));
    await nextTick();
    expect(activeIndex.value).toBe(1);
    expect(navigateSpy).not.toHaveBeenCalled();

    // 远侧卡片同样可一步切至正中且不跳转。
    farNextSideButton.dispatchEvent(new MouseEvent('click', { cancelable: true, bubbles: true }));
    await nextTick();
    expect(activeIndex.value).toBe(2);
    expect(navigateSpy).not.toHaveBeenCalled();
  });

  it('桌面端每 5 秒自动轮播，悬停暂停离开恢复，且在移动端视口或减弱动画偏好下不自动切换', async () => {
    vi.useFakeTimers();

    const matchMediaMock = vi.fn<(query: string) => ReturnType<typeof createMediaList>>(() =>
      createMediaList(false),
    );
    vi.stubGlobal('matchMedia', matchMediaMock);

    const activeIndex = ref(0);
    const items = [createItem(1), createItem(2), createItem(3)];

    const mountDesktop = async () => {
      cleanupApp?.();
      document.body.innerHTML = '';
      const app = createApp(
        defineComponent({
          setup() {
            return () =>
              h(HomeFeaturedDesktop, {
                items,
                activeIndex: activeIndex.value,
                'onUpdate:activeIndex': (next: number) => {
                  activeIndex.value = next;
                },
              });
          },
        }),
      );
      const host = document.createElement('div');
      document.body.append(host);
      app.mount(host);
      cleanupApp = () => app.unmount();
      await nextTick();
      return host;
    };

    const host = await mountDesktop();
    const root = host.querySelector<HTMLElement>('.featured-desktop');
    if (!root) throw new Error('缺少桌面精选容器');

    await vi.advanceTimersByTimeAsync(5000);
    expect(activeIndex.value).toBe(1);

    // 悬停暂停自动轮播，离开后重新按 5 秒周期继续。
    root.dispatchEvent(new PointerEvent('pointerenter'));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(activeIndex.value).toBe(1);

    root.dispatchEvent(new PointerEvent('pointerleave'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(activeIndex.value).toBe(2);

    // 移动端视口下不启动自动轮播。
    matchMediaMock.mockImplementation((query: string) =>
      createMediaList(query.includes('max-width: 760px')),
    );
    activeIndex.value = 0;
    await mountDesktop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(activeIndex.value).toBe(0);

    // 减弱动画偏好下不启动自动轮播。
    matchMediaMock.mockImplementation((query: string) =>
      createMediaList(query.includes('prefers-reduced-motion')),
    );
    activeIndex.value = 0;
    await mountDesktop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(activeIndex.value).toBe(0);
  });
});
