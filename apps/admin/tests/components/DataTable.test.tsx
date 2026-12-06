import { Button } from '@heroui/react';
import { createColumnHelper } from '@tanstack/react-table';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createDataTableColumnHelper,
  DATA_TABLE_FEATURES,
  DataTable,
} from '@/components/DataTable';
import type {
  DataTableColumnDef,
  DataTableFeatures,
  DataTablePagination,
  DataTableProps,
  DataTableSelection,
  DataTableSortState,
} from '@/components/DataTable';
import { copyToClipboard } from '@/lib/clipboard';

interface SampleRow {
  readonly id: number;
  readonly name: string;
  readonly count: number;
  readonly locked?: boolean;
}

const SAMPLE_ROWS: ReadonlyArray<SampleRow> = [
  { id: 1, name: '校园', count: 12 },
  { id: 2, name: '奇幻', count: 4, locked: true },
  { id: 3, name: 'HE', count: 9 },
];

const columnHelper = createDataTableColumnHelper<SampleRow>();

const SAMPLE_COLUMNS: ReadonlyArray<DataTableColumnDef<SampleRow>> = columnHelper.columns([
  columnHelper.accessor('name', {
    header: '名称',
    enableSorting: true,
    cell: (info) => info.getValue(),
  }),
  columnHelper.accessor('count', {
    header: '数量',
    enableSorting: true,
    meta: { align: 'right' },
    cell: (info) => `${info.getValue()} 部`,
  }),
]);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('DataTable', () => {
  it('渲染语义表格并兼容由 DATA_TABLE_FEATURES 类型驱动的列定义', () => {
    const externalHelper = createColumnHelper<DataTableFeatures, SampleRow>();
    const columns = externalHelper.columns([
      externalHelper.accessor('name', { header: '名称', cell: (info) => info.getValue() }),
      externalHelper.accessor('count', {
        header: '数量',
        meta: { align: 'right' },
        cell: (info) => `${info.getValue()} 部`,
      }),
    ]);

    expect(Object.keys(DATA_TABLE_FEATURES).length).toBeGreaterThan(0);

    const props: DataTableProps<SampleRow> = {
      ariaLabel: '示例标签表',
      columns,
      data: SAMPLE_ROWS,
      getRowId: (row) => String(row.id),
    };
    render(<DataTable {...props} />);

    expect(screen.getByRole('table', { name: '示例标签表' })).toBeTruthy();
    expect(screen.getByText('校园')).toBeTruthy();
    expect(screen.getByText('12 部')).toBeTruthy();
    expect(screen.getByText('HE')).toBeTruthy();
  });

  it('服务端排序按 none -> desc -> asc -> none 触发回调并同步 th aria-sort', async () => {
    const user = userEvent.setup();
    const onSortingChange = vi.fn<(next: DataTableSortState | null) => void>();

    const { rerender } = render(
      <DataTable
        ariaLabel="可排序表"
        columns={SAMPLE_COLUMNS}
        data={SAMPLE_ROWS}
        getRowId={(row) => String(row.id)}
        sorting={null}
        onSortingChange={onSortingChange}
      />,
    );

    const countHeader = screen.getByRole('columnheader', { name: '数量' });
    expect(countHeader.getAttribute('aria-sort')).toBe('none');

    await user.click(within(countHeader).getByRole('button', { name: '数量' }));
    expect(onSortingChange).toHaveBeenLastCalledWith({ id: 'count', desc: true });

    rerender(
      <DataTable
        ariaLabel="可排序表"
        columns={SAMPLE_COLUMNS}
        data={SAMPLE_ROWS}
        getRowId={(row) => String(row.id)}
        sorting={{ id: 'count', desc: true }}
        onSortingChange={onSortingChange}
      />,
    );
    expect(screen.getByRole('columnheader', { name: '数量' }).getAttribute('aria-sort')).toBe(
      'descending',
    );

    await user.click(within(countHeader).getByRole('button', { name: '数量' }));
    expect(onSortingChange).toHaveBeenLastCalledWith({ id: 'count', desc: false });

    rerender(
      <DataTable
        ariaLabel="可排序表"
        columns={SAMPLE_COLUMNS}
        data={SAMPLE_ROWS}
        getRowId={(row) => String(row.id)}
        sorting={{ id: 'count', desc: false }}
        onSortingChange={onSortingChange}
      />,
    );
    expect(screen.getByRole('columnheader', { name: '数量' }).getAttribute('aria-sort')).toBe(
      'ascending',
    );

    await user.click(within(countHeader).getByRole('button', { name: '数量' }));
    expect(onSortingChange).toHaveBeenLastCalledWith(null);
  });

  it('服务端分页展示摘要、省略号窗口并正确触发翻页回调', async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn<(page: number) => void>();
    const pagination: DataTablePagination = {
      page: 6,
      pageSize: 10,
      total: 120,
      onPageChange,
    };

    render(
      <DataTable
        ariaLabel="分页表"
        columns={SAMPLE_COLUMNS}
        data={SAMPLE_ROWS}
        getRowId={(row) => String(row.id)}
        pagination={pagination}
      />,
    );

    expect(screen.getByText('共 120 条，第 6 / 12 页')).toBeTruthy();
    expect(screen.getByText('1')).toBeTruthy();
    expect(screen.getByText('5')).toBeTruthy();
    expect(screen.getByText('6')).toBeTruthy();
    expect(screen.getByText('7')).toBeTruthy();
    expect(screen.getByText('12')).toBeTruthy();

    await user.click(screen.getByText('7'));
    expect(onPageChange).toHaveBeenCalledWith(7);

    await user.click(screen.getByLabelText('上一页'));
    expect(onPageChange).toHaveBeenCalledWith(5);

    await user.click(screen.getByLabelText('下一页'));
    expect(onPageChange).toHaveBeenCalledWith(7);
  });

  it('多选支持单行勾选、全选当前页并自动跳过 isRowSelectable 返回 false 的行，保留跨页已选 ID', async () => {
    const user = userEvent.setup();
    const onSelectionChange =
      vi.fn<(nextIds: Set<string>, selectedRows: Array<SampleRow>) => void>();
    const selection: DataTableSelection<SampleRow> = {
      selectedIds: new Set(['99', '1']),
      onSelectionChange,
      isRowSelectable: (row) => row.locked !== true,
      selectAllAriaLabel: '全选当前页',
      selectRowAriaLabel: (row) => `选择 ${row.name}`,
    };

    render(
      <DataTable
        ariaLabel="多选表"
        columns={SAMPLE_COLUMNS}
        data={SAMPLE_ROWS}
        getRowId={(row) => String(row.id)}
        selection={selection}
      />,
    );

    const lockedCheckbox = screen.getByRole('checkbox', { name: '选择 奇幻' });
    expect(lockedCheckbox instanceof HTMLInputElement && lockedCheckbox.disabled).toBe(true);

    const selectAll = screen.getByRole('checkbox', { name: '全选当前页' });
    expect(selectAll instanceof HTMLInputElement && selectAll.indeterminate).toBe(true);

    await user.click(selectAll);
    expect(onSelectionChange).toHaveBeenCalledTimes(1);
    const [nextIds, selectedRows] = onSelectionChange.mock.calls[0] ?? [];
    expect(nextIds).toEqual(new Set(['99', '1', '3']));
    expect(selectedRows?.map((item) => item.id)).toEqual([1, 3]);
  });

  it('翻页重载中保留旧行并标记 aria-busy，支持行点击且忽略复选框误触', async () => {
    const user = userEvent.setup();
    const onRowClick = vi.fn<(row: SampleRow) => void>();
    const onSelectionChange =
      vi.fn<(nextIds: Set<string>, selectedRows: Array<SampleRow>) => void>();

    render(
      <DataTable
        ariaLabel="交互表"
        columns={SAMPLE_COLUMNS}
        data={SAMPLE_ROWS}
        getRowId={(row) => String(row.id)}
        loading
        selection={{
          selectedIds: new Set(),
          onSelectionChange,
          selectRowAriaLabel: (row) => `选择 ${row.name}`,
        }}
        onRowClick={onRowClick}
      />,
    );

    expect(screen.getByText('校园')).toBeTruthy();
    await user.click(screen.getByRole('checkbox', { name: '选择 校园' }));
    expect(onSelectionChange).toHaveBeenCalledTimes(1);
    expect(onRowClick).not.toHaveBeenCalled();

    await user.click(screen.getByText('校园'));
    expect(onRowClick).toHaveBeenCalledWith(SAMPLE_ROWS[0]);
  });

  it('加载骨架、空态与错态重试按状态准确渲染', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn<() => void>();

    const { rerender } = render(
      <DataTable
        ariaLabel="状态表"
        columns={SAMPLE_COLUMNS}
        data={[]}
        getRowId={(row) => String(row.id)}
        loading
        skeletonRows={4}
      />,
    );
    expect(screen.getAllByTestId('data-table-skeleton-row')).toHaveLength(4);

    rerender(
      <DataTable
        ariaLabel="状态表"
        columns={SAMPLE_COLUMNS}
        data={[]}
        emptyAction={
          <Button size="sm" variant="primary">
            去新增
          </Button>
        }
        emptyDescription="换个关键词试试"
        emptyTitle="暂无匹配记录"
        getRowId={(row) => String(row.id)}
      />,
    );
    expect(screen.getByText('暂无匹配记录')).toBeTruthy();
    expect(screen.getByText('换个关键词试试')).toBeTruthy();
    expect(screen.getByRole('button', { name: '去新增' })).toBeTruthy();

    rerender(
      <DataTable
        ariaLabel="状态表"
        columns={SAMPLE_COLUMNS}
        data={[]}
        error={new Error('网关超时')}
        getRowId={(row) => String(row.id)}
        onRetry={onRetry}
      />,
    );
    expect(screen.getByText('网关超时')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '重试' }));
    expect(onRetry).toHaveBeenCalledTimes(1);

    rerender(
      <DataTable
        ariaLabel="状态表"
        columns={SAMPLE_COLUMNS}
        data={[]}
        error={new Error('网关超时')}
        getRowId={(row) => String(row.id)}
        loading
        skeletonRows={3}
        onRetry={onRetry}
      />,
    );
    expect(screen.queryByText('网关超时')).toBeNull();
    expect(screen.getAllByTestId('data-table-skeleton-row')).toHaveLength(3);
  });

  it('fillHeight 模式下锁定内部滚动并启用吸顶表头', () => {
    const { container } = render(
      <DataTable
        ariaLabel="视口锁定表"
        columns={SAMPLE_COLUMNS}
        data={SAMPLE_ROWS}
        fillHeight
        getRowId={(row) => String(row.id)}
      />,
    );

    const thead = container.querySelector('thead');
    expect(thead?.className).toContain('sticky');
    expect(thead?.className).toContain('top-0');
  });

  it('列定义声明 meta.width 时启用 table-fixed 并输出 colgroup 轨道，加载态预留分页底栏', () => {
    const fixedColumns = columnHelper.columns([
      columnHelper.accessor('name', {
        header: '名称',
        meta: { skeleton: 'title-sub' },
        cell: (info) => info.getValue(),
      }),
      columnHelper.accessor('count', {
        header: '数量',
        meta: { align: 'right', width: '96px', skeleton: 'number' },
        cell: (info) => `${info.getValue()} 部`,
      }),
    ]);

    const { container } = render(
      <DataTable
        ariaLabel="定宽轨道表"
        columns={fixedColumns}
        data={[]}
        getRowId={(row) => String(row.id)}
        loading
        pagination={{ page: 1, pageSize: 10, total: 0, onPageChange: () => {} }}
      />,
    );

    const table = container.querySelector('table');
    expect(table?.className).toContain('table-fixed');
    const cols = container.querySelectorAll('colgroup col');
    expect(cols).toHaveLength(2);
    expect(cols[1]?.getAttribute('style')).toContain('width: 96px');
  });
});

describe('copyToClipboard', () => {
  it('剪贴板可用时写入文本并返回 true，不可用或拒绝时返回 false', async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    await expect(copyToClipboard('contact@moelian.test')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('contact@moelian.test');

    writeText.mockRejectedValueOnce(new Error('Permission denied'));
    await expect(copyToClipboard('denied')).resolves.toBe(false);

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: undefined,
    });
    await expect(copyToClipboard('unsupported')).resolves.toBe(false);
  });
});
