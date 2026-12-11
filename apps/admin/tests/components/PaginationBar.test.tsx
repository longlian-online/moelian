import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { PaginationBar } from '@/components/PaginationBar';

const PAGE_SIZE_BUTTON_RE = /每页显示条数/;

describe('PaginationBar', () => {
  it('total 为 0 时按 loading 渲染骨架占位，非加载且无前置插槽时返回空', () => {
    const onPageChange = vi.fn<(page: number) => void>();

    const { container, rerender } = render(
      <PaginationBar loading page={1} pageSize={20} total={0} onPageChange={onPageChange} />,
    );
    expect(screen.getByTestId('pagination-bar-loading')).toBeTruthy();

    rerender(
      <PaginationBar
        loading={false}
        page={1}
        pageSize={20}
        total={0}
        onPageChange={onPageChange}
      />,
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <PaginationBar
        leadingSlot={<span data-testid="leading-meta">已选 0 项</span>}
        loading={false}
        page={1}
        pageSize={20}
        total={0}
        onPageChange={onPageChange}
      />,
    );
    expect(screen.getByTestId('leading-meta').textContent).toBe('已选 0 项');
  });

  it('支持自定义单位文案与单页时隐藏翻页按钮', () => {
    const onPageChange = vi.fn<(page: number) => void>();

    render(
      <PaginationBar
        page={1}
        pageSize={20}
        total={12}
        unitLabel="封来信"
        onPageChange={onPageChange}
      />,
    );

    expect(screen.getByText('共 12 封来信，第 1 / 1 页')).toBeTruthy();
    expect(screen.queryByLabelText('上一页')).toBeNull();
    expect(screen.queryByLabelText('下一页')).toBeNull();
  });

  it('多页场景按页码区间生成省略号，支持上下页与指定页点击', async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn<(page: number) => void>();

    const { rerender } = render(
      <PaginationBar
        page={1}
        pageSize={10}
        total={120}
        unitLabel="部"
        onPageChange={onPageChange}
      />,
    );

    expect(screen.getByText('共 120 部，第 1 / 12 页')).toBeTruthy();
    expect(screen.getByText('5')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.queryByText('6')).toBeNull();

    await user.click(screen.getByLabelText('下一页'));
    expect(onPageChange).toHaveBeenCalledWith(2);

    rerender(
      <PaginationBar
        page={6}
        pageSize={10}
        total={120}
        unitLabel="部"
        onPageChange={onPageChange}
      />,
    );
    expect(screen.getByText('5')).toBeTruthy();
    expect(screen.getByText('6')).toBeTruthy();
    expect(screen.getByText('7')).toBeTruthy();
    expect(screen.queryByText('2')).toBeNull();
    expect(screen.queryByText('11')).toBeNull();

    await user.click(screen.getByLabelText('上一页'));
    expect(onPageChange).toHaveBeenCalledWith(5);

    rerender(
      <PaginationBar
        page={11}
        pageSize={10}
        total={120}
        unitLabel="部"
        onPageChange={onPageChange}
      />,
    );
    expect(screen.getByText('8')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();
    expect(screen.queryByText('4')).toBeNull();

    await user.click(screen.getByText('12'));
    expect(onPageChange).toHaveBeenCalledWith(12);
  });

  it('提供 pageSizeOptions 时渲染每页条数选择器并触发切换', async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn<(page: number) => void>();
    const onPageSizeChange = vi.fn<(pageSize: number) => void>();

    render(
      <PaginationBar
        leadingSlot={<span data-testid="table-summary">附加信息</span>}
        page={1}
        pageSize={20}
        pageSizeOptions={[20, 40, 80]}
        total={100}
        onPageChange={onPageChange}
        onPageSizeChange={onPageSizeChange}
      />,
    );

    expect(screen.getByTestId('table-summary')).toBeTruthy();
    expect(screen.getByText('共 100 条，第 1 / 5 页')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: PAGE_SIZE_BUTTON_RE }));
    await user.click(screen.getByRole('option', { name: '40 条/页' }));
    expect(onPageSizeChange).toHaveBeenCalledWith(40);
  });
});
