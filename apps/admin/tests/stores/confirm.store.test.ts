import { beforeEach, describe, expect, it } from 'vitest';

import { confirm, useConfirmStore } from '@/stores/confirm.store';

describe('useConfirmStore', () => {
  beforeEach(() => {
    useConfirmStore.getState().reset();
  });

  it('点击确认时解析 Promise 为 true 并关闭状态', async () => {
    const pending = confirm({
      title: '发布这 3 话章节？',
      description: '发布后读者即可在主站阅读。',
      confirmLabel: '立即发布',
    });

    const state = useConfirmStore.getState();
    expect(state.open).toBe(true);
    expect(state.options?.title).toBe('发布这 3 话章节？');
    expect(state.options?.confirmLabel).toBe('立即发布');
    expect(state.options?.cancelLabel).toBe('取消');
    expect(state.options?.tone).toBe('accent');

    useConfirmStore.getState().resolveConfirm(true);
    await expect(pending).resolves.toBe(true);
    expect(useConfirmStore.getState().open).toBe(false);
  });

  it('取消时解析为 false', async () => {
    const pending = confirm({ title: '撤回草稿？', tone: 'warning' });
    useConfirmStore.getState().resolveConfirm(false);

    await expect(pending).resolves.toBe(false);
    expect(useConfirmStore.getState().open).toBe(false);
  });

  it('重入唤起时自动以 false 结束上一个未决 Promise', async () => {
    const first = confirm({ title: '第一次确认' });
    const second = confirm({ title: '第二次确认', tone: 'danger' });

    await expect(first).resolves.toBe(false);
    expect(useConfirmStore.getState().open).toBe(true);
    expect(useConfirmStore.getState().options?.title).toBe('第二次确认');

    useConfirmStore.getState().resolveConfirm(true);
    await expect(second).resolves.toBe(true);
  });

  it('reset 清理状态并释放未决 Promise', async () => {
    const pending = confirm({ title: '清理测试' });
    useConfirmStore.getState().reset();

    await expect(pending).resolves.toBe(false);
    expect(useConfirmStore.getState().open).toBe(false);
    expect(useConfirmStore.getState().options).toBeNull();
  });
});
