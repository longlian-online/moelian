import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import { confirm, useConfirmStore } from '@/stores/confirm.store';

const PUBLIC_NOTICE_RE = /将向主站读者公开/;

describe('ConfirmDialog', () => {
  beforeEach(() => {
    useConfirmStore.getState().reset();
  });

  it('渲染标题、换行说明并响应确认与取消按钮', async () => {
    const user = userEvent.setup();
    render(<ConfirmDialog />);

    let decisionPromise: Promise<boolean> | undefined;
    act(() => {
      decisionPromise = confirm({
        title: '上架这部作品？',
        description: '将向主站读者公开。\n可随时切回草稿。',
        confirmLabel: '确认上架',
        cancelLabel: '先等等',
      });
    });

    expect(await screen.findByRole('alertdialog')).toBeTruthy();
    expect(screen.getByText('上架这部作品？')).toBeTruthy();
    expect(screen.getByText(PUBLIC_NOTICE_RE)).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '确认上架' }));
    await expect(decisionPromise).resolves.toBe(true);

    let cancelPromise: Promise<boolean> | undefined;
    act(() => {
      cancelPromise = confirm({ title: '撤销改动？' });
    });
    expect(await screen.findByText('撤销改动？')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '取消' }));
    await expect(cancelPromise).resolves.toBe(false);
  });

  it('danger 模式下按 ESC 与点击遮罩不会误关闭，须显式点击按钮', async () => {
    const user = userEvent.setup();
    render(<ConfirmDialog />);

    let decisionPromise: Promise<boolean> | undefined;
    act(() => {
      decisionPromise = confirm({
        title: '下架最后一话已发布章节？',
        description: '继续操作将同步把《白夜回声》转为草稿（从主站下架）。',
        confirmLabel: '仍要下架',
        tone: 'danger',
      });
    });

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog).toBeTruthy();

    await user.keyboard('{Escape}');
    expect(screen.getByRole('alertdialog')).toBeTruthy();
    expect(useConfirmStore.getState().open).toBe(true);

    const backdrop = document.querySelector('[data-slot="alert-dialog-backdrop"]');
    if (backdrop instanceof HTMLElement) {
      await user.click(backdrop);
    }
    expect(useConfirmStore.getState().open).toBe(true);

    await user.click(screen.getByRole('button', { name: '仍要下架' }));
    await expect(decisionPromise).resolves.toBe(true);
    await waitFor(() => {
      expect(useConfirmStore.getState().open).toBe(false);
    });
  });

  it('非 danger 模式允许按 ESC 取消', async () => {
    const user = userEvent.setup();
    render(<ConfirmDialog />);

    let decisionPromise: Promise<boolean> | undefined;
    act(() => {
      decisionPromise = confirm({
        title: '放弃筛选条件？',
        tone: 'accent',
      });
    });

    await screen.findByRole('alertdialog');
    await user.keyboard('{Escape}');
    await expect(decisionPromise).resolves.toBe(false);
  });
});
