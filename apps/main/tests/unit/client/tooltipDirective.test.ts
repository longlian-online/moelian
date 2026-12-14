// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, onBeforeUnmount, ref, withDirectives } from 'vue';

import { createTooltipDirective } from '~/utils/tooltipDirective';

interface ActiveTooltip {
  activator: HTMLElement | undefined;
  location: string | undefined;
  text: string;
}

const activeTooltips = vi.hoisted(() => new Set<ActiveTooltip>());

vi.mock('vuetify/components', () => ({
  VTooltip: defineComponent({
    name: 'VTooltip',
    props: {
      activator: { type: Object, required: false, default: undefined },
      location: { type: String, required: false, default: undefined },
      eager: { type: Boolean, required: false, default: false },
      maxWidth: { type: String, required: false, default: undefined },
      contentClass: { type: String, required: false, default: undefined },
    },
    setup(props, { slots }) {
      const record: ActiveTooltip = {
        activator: props.activator instanceof HTMLElement ? props.activator : undefined,
        location: props.location,
        text: '',
      };
      activeTooltips.add(record);
      onBeforeUnmount(() => {
        activeTooltips.delete(record);
      });
      return () => {
        const nodes = slots.default?.() ?? [];
        record.location = props.location;
        record.text = nodes
          .map((node) => (typeof node.children === 'string' ? node.children : ''))
          .join('');
        return h('div', { class: 'mock-v-tooltip' }, nodes);
      };
    },
  }),
}));

afterEach(() => {
  activeTooltips.clear();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('v-tooltip 指令生命周期与能力门控', () => {
  it('在禁用态不挂载浮层，启用与空值、方位切换以及卸载时同步挂载和清理', async () => {
    const enabled = ref(false);
    const text = ref<string | undefined>('完整作品简介');
    const location = ref<'bottom' | 'top' | 'left'>('bottom');
    let targetEl: HTMLElement | undefined;

    const app = createApp(
      defineComponent({
        setup() {
          return () => {
            const vnode = h('span', {
              ref: (el) => {
                if (el instanceof HTMLElement) targetEl = el;
              },
            });
            return withDirectives(vnode, [[directive, text.value, location.value]]);
          };
        },
      }),
    );

    const { directive, dispose } = createTooltipDirective({
      appContext: app._context,
      isEnabled: enabled,
    });

    const host = document.createElement('div');
    document.body.append(host);
    app.mount(host);

    // 移动端或无 hover 能力时不挂载浮层。
    expect(activeTooltips.size).toBe(0);

    // 切换为允许悬浮时立即挂载。
    enabled.value = true;
    await nextTick();
    expect(activeTooltips.size).toBe(1);
    const [firstTooltip] = [...activeTooltips];
    expect(firstTooltip?.activator).toBe(targetEl);
    expect(firstTooltip?.location).toBe('bottom');
    expect(firstTooltip?.text).toBe('完整作品简介');

    // 方位参数变化时同步更新 location。
    location.value = 'top';
    await nextTick();
    expect([...activeTooltips][0]?.location).toBe('top');

    // 文案清空时卸载浮层，重新赋值后恢复挂载。
    text.value = undefined;
    await nextTick();
    expect(activeTooltips.size).toBe(0);

    text.value = '更新后的提示';
    location.value = 'left';
    await nextTick();
    expect(activeTooltips.size).toBe(1);
    expect([...activeTooltips][0]?.text).toBe('更新后的提示');
    expect([...activeTooltips][0]?.location).toBe('left');

    // 再次切换为禁用态时自动卸载。
    enabled.value = false;
    await nextTick();
    expect(activeTooltips.size).toBe(0);

    // 重新启用后卸载宿主元素，确保彻底清理。
    enabled.value = true;
    await nextTick();
    expect(activeTooltips.size).toBe(1);

    app.unmount();
    expect(activeTooltips.size).toBe(0);
    dispose();
  });
});
