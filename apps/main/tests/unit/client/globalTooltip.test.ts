// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp, defineComponent, h, nextTick, ref } from 'vue';

import { provideGlobalTooltip, useGlobalTooltip } from '~/composables/useGlobalTooltip';

beforeEach(() => {
  setActivePinia(createPinia());
});

afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('全局单例 Tooltip 控制器与能力门控', () => {
  it('在禁用态拒绝打开，启用态复用单实例并在方位切换、失焦、切路由及宿主卸载时清理', async () => {
    const enabled = ref(false);
    const routeKey = ref('/manga/1');
    const showChild = ref(true);
    const dynamicTitle = ref('完整作品标题');
    let controllerRef: ReturnType<typeof provideGlobalTooltip> | undefined;
    let firstEl: HTMLElement | undefined;
    let secondEl: HTMLElement | undefined;

    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const Child = defineComponent({
      setup() {
        const { tooltipListeners } = useGlobalTooltip();
        return () =>
          h('div', [
            h(
              'button',
              {
                ...tooltipListeners(dynamicTitle.value, {
                  location: 'bottom',
                  copy: dynamicTitle.value,
                }),
                ref: (el) => {
                  if (el instanceof HTMLElement) firstEl = el;
                },
              },
              '标题',
            ),
            h(
              'button',
              {
                ...tooltipListeners('章节提示', { location: 'top' }),
                ref: (el) => {
                  if (el instanceof HTMLElement) secondEl = el;
                },
              },
              '章节',
            ),
          ]);
      },
    });

    const Root = defineComponent({
      setup() {
        controllerRef = provideGlobalTooltip({
          isEnabled: enabled,
          routeKey,
        });
        return () => (showChild.value ? h(Child) : null);
      },
    });

    const host = document.createElement('div');
    document.body.append(host);
    const app = createApp(Root);
    app.mount(host);

    if (!controllerRef || !firstEl || !secondEl) {
      throw new Error('expected tooltip controller and trigger elements');
    }

    // 移动端或无 hover 能力时不打开浮层。
    firstEl.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    expect(controllerRef.visible.value).toBe(false);
    expect(controllerRef.target.value).toBeNull();

    // 启用后，触摸事件仍不触发悬浮提示。
    enabled.value = true;
    await nextTick();
    firstEl.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'touch' }));
    expect(controllerRef.visible.value).toBe(false);

    // 鼠标移入第一个元素时打开单例浮层。
    firstEl.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    expect(controllerRef.visible.value).toBe(true);
    expect(controllerRef.target.value).toBe(firstEl);
    expect(controllerRef.text.value).toBe('完整作品标题');
    expect(controllerRef.location.value).toBe('bottom');

    // 移入第二个元素时直接复用同一单例并切换锚点与方位。
    secondEl.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    expect(controllerRef.visible.value).toBe(true);
    expect(controllerRef.target.value).toBe(secondEl);
    expect(controllerRef.text.value).toBe('章节提示');
    expect(controllerRef.location.value).toBe('top');

    // 旧元素的离开事件不会误关当前活跃元素的提示。
    firstEl.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
    expect(controllerRef.visible.value).toBe(true);
    expect(controllerRef.target.value).toBe(secondEl);

    // 路由切换时自动关闭。
    routeKey.value = '/manga/2';
    await nextTick();
    expect(controllerRef.visible.value).toBe(false);
    expect(controllerRef.target.value).toBeNull();

    // 重新打开后，触发组件卸载自动清理浮层。
    firstEl.dispatchEvent(new FocusEvent('focusin'));
    expect(controllerRef.visible.value).toBe(true);
    showChild.value = false;
    await nextTick();
    expect(controllerRef.visible.value).toBe(false);
    expect(controllerRef.target.value).toBeNull();

    // 禁用态变化时也自动清理。
    showChild.value = true;
    await nextTick();
    firstEl.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
    expect(controllerRef.visible.value).toBe(true);
    enabled.value = false;
    await nextTick();
    expect(controllerRef.visible.value).toBe(false);

    // 右键复制始终使用最新响应式值（修复旧 v-copy 缺失 updated 钩子导致的陈旧值问题）。
    dynamicTitle.value = '更新后的标题';
    await nextTick();
    firstEl.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect(writeText).toHaveBeenCalledWith('更新后的标题');

    app.unmount();
  });
});
