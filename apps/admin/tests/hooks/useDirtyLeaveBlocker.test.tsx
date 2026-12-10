import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import { useDirtyLeaveBlocker } from '@/hooks/useDirtyLeaveBlocker';
import { useConfirmStore } from '@/stores/confirm.store';

const renderBlockerRouter = ({
  isDirty,
  disabled = false,
}: {
  isDirty: boolean;
  disabled?: boolean;
}) => {
  const EditorProbe = () => {
    const { allowNextNavigation } = useDirtyLeaveBlocker({ isDirty, disabled });

    return (
      <div>
        <span>编辑页</span>
        <Link to="/works/new">前往下一页</Link>
        <button type="button" onClick={allowNextNavigation}>
          允许下一次离开
        </button>
      </div>
    );
  };

  const rootRoute = createRootRoute({
    component: () => (
      <>
        <Outlet />
        <ConfirmDialog />
      </>
    ),
  });

  const editorRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/',
    component: EditorProbe,
  });

  const nextRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: '/works/new',
    component: () => <span>目标页</span>,
  });

  const router = createRouter({
    routeTree: rootRoute.addChildren([editorRoute, nextRoute]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });

  return render(<RouterProvider router={router} />);
};

beforeEach(() => {
  useConfirmStore.getState().reset();
});

afterEach(() => {
  cleanup();
  useConfirmStore.getState().reset();
});

describe('useDirtyLeaveBlocker', () => {
  it('存在未保存修改时弹窗拦截离开，取消留原地、确认放弃后放行', async () => {
    const user = userEvent.setup();
    renderBlockerRouter({ isDirty: true });
    expect(await screen.findByText('编辑页')).toBeTruthy();

    await user.click(screen.getByRole('link', { name: '前往下一页' }));
    expect(await screen.findByText('离开当前页面？')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '继续编辑' }));
    await waitFor(() => {
      expect(screen.queryByText('离开当前页面？')).toBeNull();
    });
    expect(screen.getByText('编辑页')).toBeTruthy();

    await user.click(screen.getByRole('link', { name: '前往下一页' }));
    expect(await screen.findByText('离开当前页面？')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '放弃并离开' }));
    expect(await screen.findByText('目标页')).toBeTruthy();
  });

  it('调用 allowNextNavigation 后免弹窗直接放行', async () => {
    const user = userEvent.setup();
    renderBlockerRouter({ isDirty: true });
    expect(await screen.findByText('编辑页')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '允许下一次离开' }));
    await user.click(screen.getByRole('link', { name: '前往下一页' }));

    expect(await screen.findByText('目标页')).toBeTruthy();
    expect(screen.queryByText('离开当前页面？')).toBeNull();
  });
});
