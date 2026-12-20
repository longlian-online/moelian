// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick } from 'vue';
import type { PropType } from 'vue';
import { createVuetify } from 'vuetify';
import type { IconProps } from 'vuetify';

import { TIP_CUSTOM_ICONS } from '#shared/constants/tip-icons';
import { VUETIFY_ICON_ALIASES } from '#shared/constants/vuetify-icons';
import Tip from '~/components/common/Tip.vue';
import { useTip } from '~/composables/useTip';
import { useTipStore } from '~/stores/tips';
import type { TipTone } from '~/stores/tips';

const TestIcon = defineComponent({
  name: 'TestIcon',
  props: {
    tag: {
      type: [String, Object, Function] as PropType<IconProps['tag']>,
      required: true,
    },
    icon: {
      type: [String, Function, Object, Array] as PropType<IconProps['icon']>,
      default: undefined,
    },
  },
  setup(props) {
    return () =>
      h(props.tag, {
        'data-test-icon': typeof props.icon === 'string' ? props.icon : '',
      });
  },
});

let cleanupApp: (() => void) | undefined;

afterEach(() => {
  cleanupApp?.();
  cleanupApp = undefined;
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useTipStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('保留 timeout: -1 与受控 icon，并在后续未传 icon 时清除覆写', () => {
    const store = useTipStore();
    store.show('分享海报已保存', 'success', { timeout: -1, icon: 'download' });

    expect(store.isVisible).toBe(true);
    expect(store.message).toBe('分享海报已保存');
    expect(store.tone).toBe('success');
    expect(store.timeout).toBe(-1);
    expect(store.icon).toBe('download');

    store.show('正在上传...', 'info', { timeout: -1 });
    expect(store.tone).toBe('info');
    expect(store.icon).toBeUndefined();
  });

  it('未传选项或传入 0 时回退到默认 3000ms，并支持 hide 关闭', () => {
    const store = useTipStore();
    store.show('操作成功', 'success', { timeout: 0 });

    expect(store.isVisible).toBe(true);
    expect(store.tone).toBe('success');
    expect(store.timeout).toBe(3000);

    store.show('自定义时长', 'warning', { timeout: 5000 });
    expect(store.tone).toBe('warning');
    expect(store.timeout).toBe(5000);

    store.hide();
    expect(store.isVisible).toBe(false);
  });
});

describe('useTip', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('通过语义方法写入对应 tone 并透传 timeout、受控 icon 与 hide', () => {
    const store = useTipStore();
    const tip = useTip();

    tip.success('分享海报已保存', { icon: 'download' });
    expect(store.isVisible).toBe(true);
    expect(store.message).toBe('分享海报已保存');
    expect(store.tone).toBe('success');
    expect(store.timeout).toBe(3000);
    expect(store.icon).toBe('download');

    tip.info('已退出登录');
    expect(store.message).toBe('已退出登录');
    expect(store.tone).toBe('info');
    expect(store.icon).toBeUndefined();

    tip.warning('登录已失效', { timeout: 5000 });
    expect(store.message).toBe('登录已失效');
    expect(store.tone).toBe('warning');
    expect(store.timeout).toBe(5000);

    tip.error('操作失败', { timeout: -1 });
    expect(store.message).toBe('操作失败');
    expect(store.tone).toBe('error');
    expect(store.timeout).toBe(-1);

    tip.hide();
    expect(store.isVisible).toBe(false);
  });

  it('无活跃 Pinia 实例时静默忽略且不抛错', () => {
    setActivePinia(undefined);
    const tip = useTip();

    expect(() => {
      tip.info('离线提示');
      tip.hide();
    }).not.toThrow();
  });
});

describe('Tip 组件呈现适配', () => {
  beforeEach(() => {
    vi.stubGlobal('visualViewport', {
      width: 1280,
      height: 800,
      offsetLeft: 0,
      offsetTop: 0,
      scale: 1,
      addEventListener: vi.fn<() => void>(),
      removeEventListener: vi.fn<() => void>(),
    });
  });

  it('按 tone 渲染对应语义色、贴顶位置与 SSOT 图标，并支持点击关闭按钮收起', async () => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const vuetify = createVuetify({
      icons: {
        defaultSet: 'test',
        aliases: VUETIFY_ICON_ALIASES,
        sets: {
          test: { component: TestIcon },
        },
      },
    });

    const host = document.createElement('div');
    document.body.append(host);
    const app = createApp(
      defineComponent({
        setup() {
          return () => h(Tip);
        },
      }),
    );
    app.use(pinia);
    app.use(vuetify);
    app.mount(host);
    cleanupApp = () => {
      app.unmount();
    };

    const store = useTipStore(pinia);
    const tip = useTip();

    const cases: Array<TipTone> = ['success', 'info', 'warning', 'error'];
    for (const tone of cases) {
      tip[tone](`消息-${tone}`);
      await nextTick();

      const snackbar = document.body.querySelector('.global-tip-snackbar');
      expect(snackbar?.classList.contains('v-snackbar--top')).toBe(true);

      const wrapper = snackbar?.querySelector('.v-snackbar__wrapper');
      expect(wrapper?.classList.contains(`bg-${tone}`)).toBe(true);
      expect(document.body.textContent).toContain(`消息-${tone}`);

      const icons = Array.from(document.body.querySelectorAll('[data-test-icon]'), (el) =>
        el.getAttribute('data-test-icon'),
      );
      expect(icons).toContain(VUETIFY_ICON_ALIASES[tone]);
      expect(icons).toContain(VUETIFY_ICON_ALIASES.close);
    }

    tip.success('分享海报已保存', { icon: 'download' });
    await nextTick();
    const downloadIcons = Array.from(document.body.querySelectorAll('[data-test-icon]'), (el) =>
      el.getAttribute('data-test-icon'),
    );
    expect(downloadIcons).toContain(TIP_CUSTOM_ICONS.download);
    expect(downloadIcons).not.toContain(VUETIFY_ICON_ALIASES.success);

    tip.error('操作失败');
    await nextTick();
    const resetIcons = Array.from(document.body.querySelectorAll('[data-test-icon]'), (el) =>
      el.getAttribute('data-test-icon'),
    );
    expect(resetIcons).toContain(VUETIFY_ICON_ALIASES.error);
    expect(resetIcons).not.toContain(TIP_CUSTOM_ICONS.download);

    const closeButton = document.body.querySelector<HTMLButtonElement>(
      'button[aria-label="关闭提示"]',
    );
    expect(closeButton).not.toBeNull();
    closeButton?.click();
    await nextTick();
    expect(store.isVisible).toBe(false);
  });
});
