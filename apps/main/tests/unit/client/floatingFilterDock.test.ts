// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Component } from 'vue';
import { createApp, defineComponent, h, KeepAlive, nextTick, ref } from 'vue';
import { createVuetify } from 'vuetify';

import FloatingFilterDock from '~/components/common/FloatingFilterDock.vue';
import type { FloatingFilterOption } from '~/components/common/FloatingFilterRow.vue';
import FloatingFilterRow from '~/components/common/FloatingFilterRow.vue';

let cleanupApp: (() => void) | undefined;

afterEach(() => {
  cleanupApp?.();
  cleanupApp = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const mountComponent = (root: Component) => {
  const app = createApp(root);
  app.use(createVuetify());
  const host = document.createElement('div');
  document.body.append(host);
  app.mount(host);
  cleanupApp = () => app.unmount();
  return host;
};

describe('FloatingFilterDock 与 FloatingFilterRow 交互及无障碍行为', () => {
  it('支持弹层开关、外部点击与 Esc 关闭并恢复焦点、以及折叠拉耳文案覆盖所有激活组合', async () => {
    const open = ref(false);
    const quickLabel = ref('最新更新');
    const quickActive = ref(false);
    const filterLabel = ref('筛选');
    const filterActive = ref(false);
    const hideFilter = ref(false);
    const selectedKeys: Array<string> = [];

    const options: Array<FloatingFilterOption<'Short' | 'Long'>> = [
      { key: 'Short', label: '短篇', active: false },
      { key: 'Long', label: '长篇', active: true },
    ];

    const host = mountComponent(
      defineComponent({
        setup() {
          return () =>
            h(
              FloatingFilterDock as Component,
              {
                open: open.value,
                'onUpdate:open': (val: boolean) => {
                  open.value = val;
                },
                quickLabel: quickLabel.value,
                quickActive: quickActive.value,
                filterLabel: filterLabel.value,
                filterActive: filterActive.value,
                hideFilter: hideFilter.value,
                popoverAriaLabel: '筛选条件',
              },
              {
                default: () =>
                  h(FloatingFilterRow as Component, {
                    label: '篇幅',
                    options,
                    onSelect: (key: string) => selectedKeys.push(key),
                  }),
              },
            );
        },
      }),
    );

    const filterBtn = host.querySelector<HTMLButtonElement>('.dock-filter-btn');
    const dockEl = host.querySelector<HTMLDivElement>('.filter-dock');
    if (!filterBtn || !dockEl) throw new Error('缺少筛选按钮或悬浮容器');

    expect(filterBtn.getAttribute('aria-haspopup')).toBe('dialog');
    expect(filterBtn.getAttribute('aria-expanded')).toBe('false');
    expect(filterBtn.getAttribute('aria-controls')).toBeNull();
    expect(dockEl.classList.contains('filter-dock--open')).toBe(false);

    // 打开弹层，校验 ARIA 关联、层级类名与子行选项透传
    filterBtn.click();
    await nextTick();
    const dialog = host.querySelector<HTMLDivElement>('[role="dialog"]');
    if (!dialog) throw new Error('未渲染筛选弹层');
    expect(filterBtn.getAttribute('aria-expanded')).toBe('true');
    expect(filterBtn.getAttribute('aria-controls')).toBe(dialog.id);
    expect(dockEl.classList.contains('filter-dock--open')).toBe(true);

    const optionButtons = dialog.querySelectorAll<HTMLButtonElement>('.filter-option');
    const firstOption = optionButtons[0];
    if (!firstOption) throw new Error('缺少筛选选项按钮');
    firstOption.click();
    expect(selectedKeys).toEqual(['Short']);

    // 焦点在弹层内部时按 Esc：关闭弹层并将焦点归还筛选触发按钮
    firstOption.focus();
    expect(document.activeElement).toBe(firstOption);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await nextTick();
    expect(open.value).toBe(false);
    expect(document.activeElement).toBe(filterBtn);

    // 重新打开后点击文档外部关闭，点击内部保持打开
    filterBtn.click();
    await nextTick();
    dialog.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await nextTick();
    expect(open.value).toBe(true);
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    await nextTick();
    expect(open.value).toBe(false);

    // 收起为拉耳时焦点移入拉耳，且按 quickActive / filterActive 组合准确生成文案
    const collapseBtn = host.querySelector<HTMLButtonElement>('.dock-collapse-btn');
    if (!collapseBtn) throw new Error('缺少收起按钮');
    collapseBtn.click();
    await nextTick();
    const peekTab = host.querySelector<HTMLButtonElement>('.dock-peek-tab');
    if (!peekTab) throw new Error('缺少底部拉耳');
    expect(document.activeElement).toBe(peekTab);
    expect(peekTab.getAttribute('aria-label')).toBe('展开筛选栏');

    quickLabel.value = '最新上架';
    quickActive.value = true;
    await nextTick();
    expect(peekTab.getAttribute('aria-label')).toBe('展开筛选栏（最新上架）');

    filterLabel.value = '短篇 · 连载中';
    filterActive.value = true;
    await nextTick();
    expect(peekTab.getAttribute('aria-label')).toBe('展开筛选栏（最新上架 · 短篇 · 连载中）');

    quickActive.value = false;
    await nextTick();
    expect(peekTab.getAttribute('aria-label')).toBe('展开筛选栏（短篇 · 连载中）');

    hideFilter.value = true;
    quickLabel.value = '漫画';
    quickActive.value = true;
    await nextTick();
    expect(peekTab.getAttribute('aria-label')).toBe('展开筛选栏（漫画）');

    // 重新展开时焦点回到收起按钮
    hideFilter.value = false;
    peekTab.click();
    await nextTick();
    const expandedCollapseBtn = host.querySelector<HTMLButtonElement>('.dock-collapse-btn');
    expect(document.activeElement).toBe(expandedCollapseBtn);
    const activeFilterBtn = host.querySelector<HTMLButtonElement>('.dock-filter-btn');
    expect(activeFilterBtn?.getAttribute('aria-label')).toBe('筛选条件：短篇 · 连载中');
  });

  it('hideFilter 切为 true 与 KeepAlive 失活均自动复位弹层开关', async () => {
    const open = ref(true);
    const hideFilter = ref(false);
    const activeView = ref<'dock' | 'other'>('dock');

    const DockHost = defineComponent({
      name: 'DockHost',
      setup() {
        return () =>
          h(FloatingFilterDock as Component, {
            open: open.value,
            'onUpdate:open': (val: boolean) => {
              open.value = val;
            },
            quickLabel: '全部',
            hideFilter: hideFilter.value,
          });
      },
    });
    const OtherHost = defineComponent({
      name: 'OtherHost',
      setup: () => () => h('div', { class: 'other' }),
    });

    mountComponent(
      defineComponent({
        setup() {
          return () =>
            h(KeepAlive, null, () => h(activeView.value === 'dock' ? DockHost : OtherHost));
        },
      }),
    );

    await nextTick();
    expect(open.value).toBe(true);

    hideFilter.value = true;
    await nextTick();
    expect(open.value).toBe(false);

    hideFilter.value = false;
    open.value = true;
    await nextTick();
    expect(open.value).toBe(true);

    activeView.value = 'other';
    await nextTick();
    expect(open.value).toBe(false);
  });
});
