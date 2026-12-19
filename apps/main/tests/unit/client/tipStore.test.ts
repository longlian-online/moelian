// @vitest-environment happy-dom
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';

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
    expect(store.icon).toBe('mdi:check');
  });
});
