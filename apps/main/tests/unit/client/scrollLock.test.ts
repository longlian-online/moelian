// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, effectScope, h, nextTick, provide, ref } from 'vue';
import type { ScrollStrategyFunction, VuetifyOptions } from 'vuetify';

import { ROOT_SURFACE_OVERRIDES_KEY, useRootSurfaceOverride } from '~/composables/useRootSurface';
import {
  applyMoelianScrollLockDefaults,
  createDocumentScrollLockController,
  createMoelianScrollLockStrategy,
  DOCUMENT_SCROLL_LOCKED_CLASS,
  DOCUMENT_SCROLL_LOCKED_SCRIM_CLASS,
  getDocumentScrollLockController,
  isDocumentScrollLocked,
} from '~/lib/scroll-lock';
import {
  formatRootSurfaceStyle,
  resolveRouteRootSurface,
  ROOT_SURFACE_PRESETS,
} from '~/utils/rootSurface';
import type { RootSurface } from '~/utils/rootSurface';
import { getLayoutViewportWidth } from '~/utils/viewport';

type ScrollStrategyData = Parameters<ScrollStrategyFunction>[0];
type ScrollStrategyProps = Parameters<ScrollStrategyFunction>[1];

const resetDocumentRoot = () => {
  document.documentElement.classList.remove(
    DOCUMENT_SCROLL_LOCKED_CLASS,
    DOCUMENT_SCROLL_LOCKED_SCRIM_CLASS,
  );
  document.documentElement.style.position = '';
  document.body.innerHTML = '';
};

afterEach(() => {
  vi.restoreAllMocks();
  resetDocumentRoot();
});

const createStrategyData = (): ScrollStrategyData => ({
  root: ref(document.createElement('div')),
  contentEl: ref(undefined),
  targetEl: ref(undefined),
  target: ref(undefined),
  isActive: ref(true),
  updateLocation: ref(undefined),
});

describe('scroll-lock 零抖动文档锁滚', () => {
  it('锁定与释放仅切换根类名，不设 position: fixed 且重复释放幂等', () => {
    const controller = createDocumentScrollLockController(document);

    expect(isDocumentScrollLocked(document)).toBe(false);
    const release = controller.acquire();

    expect(isDocumentScrollLocked(document)).toBe(true);
    expect(controller.getActiveCount()).toBe(1);
    expect(document.documentElement.classList.contains(DOCUMENT_SCROLL_LOCKED_CLASS)).toBe(true);
    expect(document.documentElement.classList.contains(DOCUMENT_SCROLL_LOCKED_SCRIM_CLASS)).toBe(
      true,
    );
    expect(document.documentElement.style.position).toBe('');

    release();
    release();
    expect(isDocumentScrollLocked(document)).toBe(false);
    expect(controller.getActiveCount()).toBe(0);
    expect(document.documentElement.classList.contains(DOCUMENT_SCROLL_LOCKED_SCRIM_CLASS)).toBe(
      false,
    );
  });

  it('嵌套弹窗按引用计数管理，乱序关闭与 scrim 组合切换不提前解锁', () => {
    const controller = createDocumentScrollLockController(document);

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

  it('Vuetify 策略与抽屉共享按文档隔离的引用计数控制器并随 effectScope 释放', () => {
    const strategy = createMoelianScrollLockStrategy();
    const drawerRelease = getDocumentScrollLockController(document).acquire({ hasScrim: true });
    const dialogScope = effectScope();
    const noScrimProps: ScrollStrategyProps & { scrim: boolean } = {
      contained: false,
      scrollStrategy: strategy,
      scrim: false,
    };

    dialogScope.run(() => {
      strategy(createStrategyData(), noScrimProps, dialogScope);
    });

    expect(getDocumentScrollLockController(document).getActiveCount()).toBe(2);
    expect(document.documentElement.classList.contains(DOCUMENT_SCROLL_LOCKED_SCRIM_CLASS)).toBe(
      true,
    );

    drawerRelease();
    expect(getDocumentScrollLockController(document).getActiveCount()).toBe(1);
    expect(isDocumentScrollLocked(document)).toBe(true);
    expect(document.documentElement.classList.contains(DOCUMENT_SCROLL_LOCKED_SCRIM_CLASS)).toBe(
      false,
    );

    dialogScope.stop();
    expect(getDocumentScrollLockController(document).getActiveCount()).toBe(0);
    expect(isDocumentScrollLocked(document)).toBe(false);
  });

  it('applyMoelianScrollLockDefaults 仅覆盖 VOverlay/VDialog/VBottomSheet 并保留既有默认项', () => {
    const strategy = createMoelianScrollLockStrategy(createDocumentScrollLockController(document));
    const vuetifyOptions: Pick<VuetifyOptions, 'defaults'> = {
      defaults: {
        VDialog: { maxWidth: 600 },
        VMenu: { scrollStrategy: 'reposition' },
      },
    };

    applyMoelianScrollLockDefaults(vuetifyOptions, strategy);

    expect(vuetifyOptions.defaults?.VOverlay?.scrollStrategy).toBe(strategy);
    expect(vuetifyOptions.defaults?.VDialog).toEqual({
      maxWidth: 600,
      scrollStrategy: strategy,
    });
    expect(vuetifyOptions.defaults?.VBottomSheet?.scrollStrategy).toBe(strategy);
    expect(vuetifyOptions.defaults?.VMenu).toEqual({ scrollStrategy: 'reposition' });
    expect(vuetifyOptions.defaults?.VTooltip).toBeUndefined();
    expect(vuetifyOptions.defaults?.VSnackbar).toBeUndefined();
  });

  it('getLayoutViewportWidth 在 Blink clientWidth 包含槽位时取 offsetWidth 较小值', () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440);
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(1440);
    vi.spyOn(document.documentElement, 'offsetWidth', 'get').mockReturnValue(1425);
    expect(getLayoutViewportWidth(window, document)).toBe(1425);
  });

  it('resolveRouteRootSurface 按路由布局与阅读主题解析外框与页面贴边底色', () => {
    expect(resolveRouteRootSurface({ meta: { layoutClass: 'bookshelf-layout' } }, 'green')).toEqual(
      {
        background: '#f4eee4',
        pageBackground: '#eee3d3',
        colorScheme: 'light',
      },
    );

    expect(resolveRouteRootSurface({ meta: { layoutClass: 'classify-layout' } }, 'green')).toEqual({
      background: '#f4eee4',
      pageBackground: '#eee3d3',
      colorScheme: 'light',
    });

    expect(resolveRouteRootSurface({ meta: { layoutClass: 'search-layout' } }, 'green')).toEqual({
      background: '#f4eee4',
      pageBackground: '#f9f5ee',
      colorScheme: 'light',
    });

    expect(resolveRouteRootSurface({ meta: { readerTheme: 'setting' } }, 'night')).toEqual({
      background: '#2B2B2B',
      pageBackground: '#2B2B2B',
      colorScheme: 'dark',
    });

    const mangaSurface = resolveRouteRootSurface({ meta: { readerTheme: 'manga' } }, 'green');
    expect(mangaSurface).toEqual({
      background: '#121212',
      pageBackground: '#121212',
      colorScheme: 'dark',
    });
    expect(formatRootSurfaceStyle(mangaSurface)).toBe(
      '--moelian-root-bg:#121212;--moelian-page-bg:#121212;--moelian-color-scheme:dark;',
    );
  });

  it('useRootSurfaceOverride 在异步切页重叠挂载期旧页卸载不清空新页底色覆盖', async () => {
    const overrides = ref<Array<{ owner: symbol; surface: RootSurface | null }>>([]);
    const showOldPage = ref(true);
    const showNewPage = ref(false);

    const PageWithOverride = defineComponent({
      props: {
        surface: {
          type: Object as () => RootSurface | null,
          default: null,
        },
      },
      setup(props) {
        useRootSurfaceOverride(() => props.surface);
        return () => h('div');
      },
    });

    const app = createApp(
      defineComponent({
        setup() {
          provide(ROOT_SURFACE_OVERRIDES_KEY, overrides);
          return () => [
            showOldPage.value
              ? h(PageWithOverride, { key: 'old', surface: ROOT_SURFACE_PRESETS.notFound })
              : null,
            showNewPage.value
              ? h(PageWithOverride, { key: 'new', surface: ROOT_SURFACE_PRESETS.networkError })
              : null,
          ];
        },
      }),
    );

    const host = document.createElement('div');
    document.body.append(host);
    app.mount(host);
    expect(overrides.value.at(-1)?.surface).toEqual(ROOT_SURFACE_PRESETS.notFound);

    showNewPage.value = true;
    await nextTick();
    expect(overrides.value.at(-1)?.surface).toEqual(ROOT_SURFACE_PRESETS.networkError);

    showOldPage.value = false;
    await nextTick();
    expect(overrides.value.at(-1)?.surface).toEqual(ROOT_SURFACE_PRESETS.networkError);

    app.unmount();
    expect(overrides.value).toEqual([]);
  });
});
