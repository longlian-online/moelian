// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, reactive, ref } from 'vue';

import SiteSectionNav from '~/components/layout/SiteSectionNav.vue';
import { desktopNavSections, isSiteSectionActive, siteSections } from '~/utils/siteSections';

const CLOSED_SVG_PATH_RE = /z\s*$/i;

const routeState = vi.hoisted(() => ({ path: '/manga' }));
const reactiveRoute = reactive(routeState);

vi.mock('#app/composables/router', () => ({
  useRoute: () => reactiveRoute,
}));

vi.mock('#app/components/nuxt-link', async () => {
  const vue = await import('vue');
  return {
    default: vue.defineComponent({
      name: 'NuxtLink',
      props: { to: { type: String, default: undefined } },
      setup(props, { slots, attrs }) {
        return () => vue.h('a', { ...attrs, href: props.to }, slots.default?.());
      },
    }),
    createNuxtLinkVNode: vue.createVNode,
    createNuxtLinkBlock: vue.createBlock,
  };
});

let cleanupApp: (() => void) | undefined;

afterEach(() => {
  cleanupApp?.();
  cleanupApp = undefined;
  reactiveRoute.path = '/manga';
  document.body.innerHTML = '';
});

describe('siteSections 导航分区匹配', () => {
  it('按完整路径或子路径前缀匹配普通分区', () => {
    expect(isSiteSectionActive('/manga', '/manga')).toBe(true);
    expect(isSiteSectionActive('/manga/19', '/manga')).toBe(true);
    expect(isSiteSectionActive('/classify/3', '/classify')).toBe(true);
    expect(isSiteSectionActive('/manga-extra', '/manga')).toBe(false);
    expect(isSiteSectionActive('/novel', '/manga')).toBe(false);
  });

  it('未传 queryTab 选项时，/shelf 在书架与历史子页下均高亮', () => {
    expect(isSiteSectionActive('/shelf', '/shelf')).toBe(true);
    expect(isSiteSectionActive('/shelf', '/shelf', undefined)).toBe(true);
    expect(isSiteSectionActive('/shelf', '/manga')).toBe(false);
  });

  it('传入 queryTab 选项时，区分 /shelf 书架与 /shelf?tab=history 历史', () => {
    expect(isSiteSectionActive('/shelf', '/shelf', { queryTab: undefined })).toBe(true);
    expect(isSiteSectionActive('/shelf', '/shelf', { queryTab: 'shelf' })).toBe(true);
    expect(isSiteSectionActive('/shelf', '/shelf', { queryTab: 'history' })).toBe(false);

    expect(isSiteSectionActive('/shelf', '/shelf?tab=history', { queryTab: 'history' })).toBe(true);
    expect(isSiteSectionActive('/shelf', '/shelf?tab=history', { queryTab: undefined })).toBe(
      false,
    );
    expect(isSiteSectionActive('/manga', '/shelf?tab=history', { queryTab: 'history' })).toBe(
      false,
    );
  });

  it('读者投稿是公开汇总，投稿中心不高亮公开分区', () => {
    expect(siteSections.find((item) => item.to === '/submissions')?.label).toBe('读者投稿');
    expect(isSiteSectionActive('/submissions', '/submissions')).toBe(true);
    expect(isSiteSectionActive('/submissions/mine', '/submissions')).toBe(false);
  });

  it('导出固定分区清单（底栏 5 项、桌面顶栏 6 项）', () => {
    expect(siteSections.map((item) => item.to)).toEqual([
      '/manga',
      '/novel',
      '/classify',
      '/submissions',
      '/shelf',
    ]);
    expect(desktopNavSections.map((item) => item.to)).toEqual([
      '/manga',
      '/novel',
      '/classify',
      '/submissions',
      '/shelf',
      '/contact',
    ]);
  });
});

describe('底栏分区图标路径与交互动效', () => {
  it('所有底栏分区图标 outline 均闭合，保证水波 clipPath 填充不漏边', () => {
    for (const section of siteSections) {
      expect(section.iconPaths.outline.length).toBeGreaterThan(0);
      for (const path of section.iconPaths.outline) {
        expect(path).toMatch(CLOSED_SVG_PATH_RE);
      }
    }
  });

  it('仅在点击底栏切换分区时播发动效，首屏、站内编程跳转与同 tab 重复点击均不触发', async () => {
    const bottom = ref(true);
    const app = createApp(
      defineComponent({
        setup() {
          return () => h(SiteSectionNav, { bottom: bottom.value });
        },
      }),
    );

    const host = document.createElement('div');
    document.body.append(host);
    app.mount(host);
    cleanupApp = () => app.unmount();
    await nextTick();

    const getIcons = () => [...host.querySelectorAll<SVGSVGElement>('svg.site-section-icon')];
    const getLinks = () => [...host.querySelectorAll<HTMLAnchorElement>('a.section-link')];

    // 首屏水合落在 /manga：仅激活态，无动效类。
    expect(getIcons()[0]?.classList.contains('site-section-icon--active')).toBe(true);
    expect(getIcons()[0]?.classList.contains('site-section-icon--animate')).toBe(false);

    // 未经底栏点击直接路由跳转到 /novel（如浏览器回退或站内链接）：不播放底栏动效。
    reactiveRoute.path = '/novel';
    await nextTick();
    expect(getIcons()[1]?.classList.contains('site-section-icon--active')).toBe(true);
    expect(getIcons()[1]?.classList.contains('site-section-icon--animate')).toBe(false);

    // 点击底栏「书架」并完成路由跳转：仅「书架」图标进入动效态。
    getLinks()[4]?.click();
    reactiveRoute.path = '/shelf';
    await nextTick();
    expect(getIcons()[4]?.classList.contains('site-section-icon--active')).toBe(true);
    expect(getIcons()[4]?.classList.contains('site-section-icon--animate')).toBe(true);
    expect(getIcons()[1]?.classList.contains('site-section-icon--animate')).toBe(false);

    // 切离到底栏外的 /search 页面后动效态清除；再编程跳回 /manga 也不播动效。
    reactiveRoute.path = '/search';
    await nextTick();
    expect(host.querySelector('.site-section-icon--animate')).toBeNull();
    reactiveRoute.path = '/manga/42';
    await nextTick();
    expect(getIcons()[0]?.classList.contains('site-section-icon--active')).toBe(true);
    expect(getIcons()[0]?.classList.contains('site-section-icon--animate')).toBe(false);

    // bottom prop 响应式切回 false 时收起底栏图标并清空状态。
    bottom.value = false;
    await nextTick();
    expect(getIcons()).toHaveLength(0);
  });
});
