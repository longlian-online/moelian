// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { createPinia, setActivePinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';
import type { Component } from 'vue';
import { parse } from 'vue/compiler-sfc';
import { createVuetify } from 'vuetify';

import UserAccountMenuActions from '~/components/account/UserAccountMenuActions.vue';
import ThemeSetting from '~/components/novel/ThemeSetting.vue';
import { useSettingsStore } from '~/stores/settings';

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

const APP_DIR = resolve(import.meta.dirname, '../../../app');

let cleanupApp: (() => void) | undefined;

afterEach(() => {
  cleanupApp?.();
  cleanupApp = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const mountComponent = (root: Component) => {
  const app = createApp(root);
  const pinia = createPinia();
  const vuetify = createVuetify();
  app.use(pinia);
  app.use(vuetify);
  setActivePinia(pinia);
  const host = document.createElement('div');
  document.body.append(host);
  app.mount(host);
  cleanupApp = () => app.unmount();
  return { host, vuetify };
};

describe('UserAccountMenuActions 与移动端顶栏头像加载', () => {
  it('PC 端 hover 菜单包含设置入口并打开设置弹窗', () => {
    const onOpenSetting = vi.fn<() => void>();
    const { host } = mountComponent(
      defineComponent({
        setup() {
          return () => h(UserAccountMenuActions as Component, { onOpenSetting });
        },
      }),
    );

    const buttons = [...host.querySelectorAll('button')];
    const settingButton = buttons.find((button) => button.textContent.trim() === '设置');
    expect(settingButton).toBeDefined();

    settingButton?.click();
    expect(onOpenSetting).toHaveBeenCalledTimes(1);

    const menuSource = readFileSync(
      resolve(APP_DIR, 'components/account/UserAccountMenu.vue'),
      'utf8',
    );
    expect(menuSource).toContain('@open-setting="openSettingsDialog"');
    expect(menuSource).toContain('content-class="reader-settings-dialog"');
    expect(menuSource).toContain('aria-label="设置"');
    expect(menuSource).toContain('<LazyReaderSettings');
    expect(menuSource).not.toContain("navigateTo('/setting')");
  });

  it('ThemeSetting 仅写入 settingsStore，不直接篡改当前页面 Vuetify 主题', async () => {
    const { host, vuetify } = mountComponent(
      defineComponent({
        setup() {
          return () => h(ThemeSetting as Component, { embedded: true });
        },
      }),
    );

    const changeThemeSpy = vi.spyOn(vuetify.theme, 'change');
    const nightButton = host.querySelector<HTMLButtonElement>('button[aria-label="夜间模式"]');
    expect(nightButton).not.toBeNull();

    nightButton?.click();
    await nextTick();

    expect(useSettingsStore().readerTheme).toBe('night');
    expect(nightButton?.getAttribute('aria-pressed')).toBe('true');
    expect(changeThemeSpy).not.toHaveBeenCalled();
  });

  it('移动端抽屉传入 topLinks 时保持既有导航列表结构', () => {
    const { host } = mountComponent(
      defineComponent({
        setup() {
          return () =>
            h(UserAccountMenuActions as Component, {
              topLinks: [
                { to: '/shelf?tab=history', label: '阅读历史', icon: 'mdi:history' },
                { to: '/setting', label: '设置', icon: 'mdi:cog-outline' },
                { to: '/contact', label: '反馈', icon: 'mdi:message-text-outline' },
              ],
            });
        },
      }),
    );

    const links = Array.from(host.querySelectorAll('nav a'), (link) => ({
      href: link.getAttribute('href'),
      label: link.textContent.trim(),
    }));
    expect(links).toEqual([
      { href: '/shelf?tab=history', label: '阅读历史' },
      { href: '/setting', label: '设置' },
      { href: '/contact', label: '反馈' },
    ]);

    const settingButtons = [...host.querySelectorAll('button')].filter(
      (button) => button.textContent.trim() === '设置',
    );
    expect(settingButtons).toHaveLength(0);
  });

  it('BaseNav 移动端头像加载使用骨架屏占位而非转圈 loading 按钮', () => {
    const source = readFileSync(resolve(APP_DIR, 'components/layout/BaseNav.vue'), 'utf8');
    const template = parse(source).descriptor.template?.content ?? '';

    expect(template).toContain('v-else-if="authLoading || !authHydrated"');
    expect(template).toContain(
      'class="journal-mobile-avatar-skeleton moelian-skeleton journal-mobile-only"',
    );
    expect(template).not.toContain(':loading="authLoading"');
  });
});
