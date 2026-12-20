// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';

import { VUETIFY_ICON_ALIASES } from '#shared/constants/vuetify-icons';
import { useTipStore } from '~/stores/tips';

describe('useTipStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('保留 timeout: -1 作为持久化提示，不回退到默认 3000ms', () => {
    const store = useTipStore();
    store.show('正在上传...', { timeout: -1, color: 'info', icon: 'mdi:upload' });

    expect(store.isVisible).toBe(true);
    expect(store.message).toBe('正在上传...');
    expect(store.timeout).toBe(-1);
    expect(store.color).toBe('info');
    expect(store.icon).toBe('mdi:upload');
  });

  it('未传或传入 0 / 空字符串时回退到默认值', () => {
    const store = useTipStore();
    store.show('操作成功', { timeout: 0, color: '', icon: '' });

    expect(store.timeout).toBe(3000);
    expect(store.color).toBe('success');
    expect(store.location).toBe('top');
    expect(store.icon).toBe(VUETIFY_ICON_ALIASES.success);
  });

  it('未传 icon 时按语义 color 自动匹配默认图标，非 success 不再误用对勾', () => {
    const store = useTipStore();

    store.show('操作失败', { color: 'error' });
    expect(store.icon).toBe(VUETIFY_ICON_ALIASES.error);

    store.show('登录已失效', { color: 'warning' });
    expect(store.icon).toBe(VUETIFY_ICON_ALIASES.warning);

    store.show('已退出登录', { color: 'info' });
    expect(store.icon).toBe(VUETIFY_ICON_ALIASES.info);

    store.show('自定义色调提示', { color: 'primary' });
    expect(store.icon).toBe(VUETIFY_ICON_ALIASES.info);
  });
});
