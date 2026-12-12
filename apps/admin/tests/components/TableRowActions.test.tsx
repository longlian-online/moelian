import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Pencil, Trash2 } from 'lucide-react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDataTableColumnHelper, DataTable } from '@/components/DataTable';
import {
  TableRowActionButton,
  TableRowActionMenu,
  TableRowActions,
  TableRowIconButton,
} from '@/components/TableRowActions';

interface ActionTestRow {
  id: number;
  title: string;
}

const columnHelper = createDataTableColumnHelper<ActionTestRow>();

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('TableRowActions', () => {
  it('渲染纯图标幽灵按钮与轻文字按钮，并在禁用态展示 Tooltip 且阻止点击冒泡穿透行点击', async () => {
    const user = userEvent.setup();
    const onRowClick = vi.fn<(row: ActionTestRow) => void>();
    const onEdit = vi.fn<() => void>();
    const onPublish = vi.fn<() => void>();

    const columns = columnHelper.columns([
      columnHelper.accessor('title', {
        header: '名称',
        cell: (info) => info.getValue(),
      }),
      columnHelper.display({
        id: 'actions',
        header: '操作',
        meta: { align: 'right', width: '148px', skeleton: 'actions' },
        cell: ({ row }) => (
          <TableRowActions>
            <TableRowIconButton
              icon={<Pencil strokeWidth={1.75} />}
              label={`编辑作品 ${row.original.title}`}
              tooltip="编辑"
              onPress={onEdit}
            />
            <TableRowActionButton isDisabled tooltip="请先发布至少 1 话章节" onPress={onPublish}>
              上架
            </TableRowActionButton>
          </TableRowActions>
        ),
      }),
    ]);

    render(
      <DataTable
        ariaLabel="操作栏测试表"
        columns={columns}
        data={[{ id: 1, title: '玫瑰誓约' }]}
        getRowId={(row) => String(row.id)}
        onRowClick={onRowClick}
      />,
    );

    const editButton = screen.getByRole('button', { name: '编辑作品 玫瑰誓约' });
    fireEvent.pointerMove(document.body, { pointerType: 'mouse' });
    fireEvent.pointerEnter(editButton, { pointerType: 'mouse' });
    expect(await screen.findByText('编辑')).toBeTruthy();

    await user.click(editButton);
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onRowClick).not.toHaveBeenCalled();

    const publishButton = screen.getByRole('button', { name: '上架' });
    expect(publishButton).toHaveProperty('disabled', true);
    const trigger = publishButton.closest('[data-slot="tooltip-trigger"]');
    expect(trigger).toBeInstanceOf(HTMLElement);
    if (!(trigger instanceof HTMLElement)) {
      throw new Error('预期禁用按钮被 Tooltip.Trigger 包裹');
    }
    fireEvent.pointerEnter(trigger, { pointerType: 'mouse' });
    expect(await screen.findByText('请先发布至少 1 话章节')).toBeTruthy();
    await user.click(trigger);
    expect(onPublish).not.toHaveBeenCalled();
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('在更多操作菜单中渲染普通项、危险项、分割线与禁用护栏说明，空列表时不渲染触发器', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn<() => void>();
    const onDelete = vi.fn<() => void>();

    const { rerender } = render(
      <TableRowActions>
        <TableRowActionMenu
          ariaLabel="标签 校园 更多操作"
          items={[
            {
              id: 'edit',
              label: '编辑标签',
              icon: <Pencil strokeWidth={1.75} />,
              onAction: onEdit,
            },
            {
              id: 'delete',
              label: '删除标签',
              description: '仍有 3 部关联作品，请先解绑',
              icon: <Trash2 strokeWidth={1.75} />,
              tone: 'danger',
              isDisabled: true,
              separatorBefore: true,
              onAction: onDelete,
            },
          ]}
        />
      </TableRowActions>,
    );

    await user.click(screen.getByRole('button', { name: '标签 校园 更多操作' }));
    const deleteItem = await screen.findByRole('menuitem', { name: '删除标签' });
    expect(deleteItem.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getByText('仍有 3 部关联作品，请先解绑')).toBeTruthy();
    expect(screen.getByRole('separator')).toBeTruthy();

    await user.click(screen.getByRole('menuitem', { name: '编辑标签' }));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(onDelete).not.toHaveBeenCalled();

    rerender(
      <TableRowActions>
        <TableRowActionMenu ariaLabel="空菜单" items={[]} />
      </TableRowActions>,
    );
    expect(screen.queryByRole('button', { name: '空菜单' })).toBeNull();
  });
});
