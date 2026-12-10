import { toast } from '@heroui/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from '@/components/ConfirmDialog';
import { AdminsPageView } from '@/features/admins/AdminsPage';
import { ADMINS_PAGE_LIMIT, adminsSearchSchema } from '@/features/admins/search';
import type { AdminsSearch } from '@/features/admins/search';
import * as authRefresh from '@/features/auth/auth-refresh';
import { useAuthStore } from '@/features/auth/auth.store';
import { resetOrpcAuthForTests } from '@/lib/orpc';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import type { AdminListItem } from '@moelian/contracts/admin';

import { jsonResponse, MOCK_ADMIN, setupTestAuthRuntime } from '../auth/auth-test-helpers';

const SELF_ADMIN_ROW: AdminListItem = {
  id: MOCK_ADMIN.id,
  username: MOCK_ADMIN.username,
  nickname: MOCK_ADMIN.nickname,
  status: 'Active',
  avatarUrl: MOCK_ADMIN.avatarUrl,
  createdAt: '2026-10-01T08:00:00.000Z',
  updatedAt: '2026-11-01T08:00:00.000Z',
};

const PEER_ACTIVE_ADMIN: AdminListItem = {
  id: 2,
  username: 'editor_alice',
  nickname: '编辑小雪',
  status: 'Active',
  avatarUrl: null,
  createdAt: '2026-10-10T08:00:00.000Z',
  updatedAt: '2026-11-02T08:00:00.000Z',
};

const PEER_DISABLED_ADMIN: AdminListItem = {
  id: 3,
  username: 'editor_claire',
  nickname: '编辑小凛',
  status: 'Disabled',
  avatarUrl: null,
  createdAt: '2026-10-15T08:00:00.000Z',
  updatedAt: '2026-11-03T08:00:00.000Z',
};

const resolveRequestUrl = (input: RequestInfo | URL): string => {
  if (typeof input === 'string') {
    return input;
  }
  return input instanceof URL ? input.toString() : input.url;
};

const parseRequestBody = (init?: RequestInit): unknown =>
  typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;

const renderAdminsView = (
  search: AdminsSearch = { status: 'all' },
  onSearchChange: (next: AdminsSearch) => void = vi.fn<(next: AdminsSearch) => void>(),
) =>
  render(
    <QueryClientProvider client={queryClient}>
      <AdminsPageView search={search} onSearchChange={onSearchChange} />
      <ConfirmDialog />
    </QueryClientProvider>,
  );

beforeEach(() => {
  queryClient.clear();
  resetOrpcAuthForTests();
  authRefresh.resetAuthRefreshRuntimeForTests();
  useAuthStore.getState().setSession('active-token', MOCK_ADMIN);
  useConfirmStore.getState().reset();
});

afterEach(async () => {
  cleanup();
  await queryClient.cancelQueries();
  queryClient.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetOrpcAuthForTests();
  authRefresh.resetAuthRefreshRuntimeForTests();
  useAuthStore.getState().reset();
  useConfirmStore.getState().reset();
});

describe('adminsSearchSchema', () => {
  it('校验合法 status 与 q 并将非法值回退默认值', () => {
    expect(ADMINS_PAGE_LIMIT).toBe(100);
    expect(adminsSearchSchema.parse({ status: 'Active', q: '  editor  ' })).toEqual({
      status: 'Active',
      q: 'editor',
    });
    expect(adminsSearchSchema.parse({ status: 'SuperAdmin', q: 'x'.repeat(101) })).toEqual({
      status: 'all',
      q: undefined,
    });
  });
});

describe('AdminsPageView', () => {
  it('彻底无 Role/角色展示，并隐藏当前登录账号的停用/重置/删除按钮', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) => {
        const url = resolveRequestUrl(input);
        if (url.includes('limit=1&status=Active')) {
          return jsonResponse({ items: [SELF_ADMIN_ROW], total: 2 });
        }
        return jsonResponse({
          items: [SELF_ADMIN_ROW, PEER_ACTIVE_ADMIN, PEER_DISABLED_ADMIN],
          total: 3,
        });
      }),
    );

    renderAdminsView();
    expect(await screen.findByText('编辑小莲')).toBeTruthy();
    expect(screen.getByText('编辑小雪')).toBeTruthy();
    expect(screen.getByText('当前账号')).toBeTruthy();
    expect(screen.getByText('个人资料与密码请在左下角菜单修改')).toBeTruthy();

    expect(screen.queryByText('角色')).toBeNull();
    expect(screen.queryByText('SuperAdmin')).toBeNull();

    expect(screen.queryByRole('button', { name: '停用成员 编辑小莲' })).toBeNull();
    expect(screen.queryByRole('button', { name: '重置成员 编辑小莲 密码' })).toBeNull();
    expect(screen.queryByRole('button', { name: '删除成员 编辑小莲' })).toBeNull();
    expect(screen.getByRole('button', { name: '编辑成员 编辑小莲 昵称' })).toBeTruthy();

    const disablePeer = screen.getByRole('button', { name: '停用成员 编辑小雪' });
    const deletePeer = screen.getByRole('button', { name: '删除成员 编辑小雪' });
    expect(disablePeer.hasAttribute('disabled')).toBe(false);
    expect(deletePeer.hasAttribute('disabled')).toBe(false);
  });

  it('全站仅剩 1 名 Active 成员时（即使带搜索过滤）准确禁用其停用与删除按钮', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input) => {
        const url = resolveRequestUrl(input);
        if (url.includes('limit=1&status=Active')) {
          return jsonResponse({ items: [PEER_ACTIVE_ADMIN], total: 1 });
        }
        return jsonResponse({ items: [PEER_ACTIVE_ADMIN], total: 1 });
      }),
    );

    renderAdminsView({ status: 'Active', q: 'alice' });
    expect(await screen.findByText('编辑小雪')).toBeTruthy();

    const disablePeer = screen.getByRole('button', { name: '停用成员 编辑小雪' });
    const deletePeer = screen.getByRole('button', { name: '删除成员 编辑小雪' });
    expect(disablePeer.hasAttribute('disabled')).toBe(true);
    expect(deletePeer.hasAttribute('disabled')).toBe(true);
  });

  it('新增成员与重置密码弹出防误关的一次性 12 位密码卡片并支持一键复制', async () => {
    const user = userEvent.setup();
    const copySpy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    const toastSuccessSpy = vi.spyOn(toast, 'success');

    let createPayload: unknown = null;
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        if (url.includes('/admin/admins/2/reset-password') && init?.method === 'POST') {
          return jsonResponse({ newPassword: 'ResetPass987' });
        }
        if (url.includes('/admin/admins') && init?.method === 'POST') {
          createPayload = parseRequestBody(init);
          return jsonResponse(
            {
              id: 10,
              username: 'editor_lily',
              nickname: '编辑小桃',
              password: 'InitPass1234',
            },
            201,
          );
        }
        if (url.includes('limit=1&status=Active')) {
          return jsonResponse({ items: [SELF_ADMIN_ROW], total: 2 });
        }
        return jsonResponse({ items: [SELF_ADMIN_ROW, PEER_ACTIVE_ADMIN], total: 2 });
      }),
    );

    renderAdminsView();
    expect(await screen.findByText('编辑小雪')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '新增成员' }));
    await user.type(screen.getByLabelText('登录用户名'), 'editor_lily');
    await user.type(screen.getByLabelText('显示昵称（可选）'), '编辑小桃');
    await user.click(screen.getByRole('button', { name: '创建成员' }));

    expect(await screen.findByTestId('one-time-password-value')).toBeTruthy();
    expect(screen.getByTestId('one-time-password-value').textContent).toBe('InitPass1234');
    expect(createPayload).toEqual({ username: 'editor_lily', nickname: '编辑小桃' });

    await user.click(screen.getByRole('button', { name: '一键复制账号密码' }));
    expect(copySpy).toHaveBeenCalledWith('用户名：editor_lily\n密码：InitPass1234');
    expect(toastSuccessSpy).toHaveBeenCalledWith('已复制账号和密码');

    await user.click(screen.getByRole('button', { name: '我已保存，关闭' }));
    await waitFor(() => {
      expect(screen.queryByTestId('one-time-password-value')).toBeNull();
    });

    await user.click(screen.getByRole('button', { name: '重置成员 编辑小雪 密码' }));
    await user.click(await screen.findByRole('button', { name: '确认重置' }));
    expect(await screen.findByTestId('one-time-password-value')).toBeTruthy();
    expect(screen.getByTestId('one-time-password-value').textContent).toBe('ResetPass987');
  });

  it('编辑本人昵称成功后同步更新 auth.store 并经 commitProfileUpdate 广播兄弟 Tab', async () => {
    const user = userEvent.setup();
    const runtime = setupTestAuthRuntime();
    let patchBody: unknown = null;

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async (input, init) => {
        const url = resolveRequestUrl(input);
        if (url.includes(`/admin/admins/${MOCK_ADMIN.id}`) && init?.method === 'PATCH') {
          patchBody = parseRequestBody(init);
          return new Response(null, { status: 204 });
        }
        if (url.includes('limit=1&status=Active')) {
          return jsonResponse({ items: [SELF_ADMIN_ROW], total: 2 });
        }
        return jsonResponse({ items: [SELF_ADMIN_ROW, PEER_ACTIVE_ADMIN], total: 2 });
      }),
    );

    renderAdminsView();
    expect(await screen.findByText('编辑小莲')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '编辑成员 编辑小莲 昵称' }));
    const input = await screen.findByLabelText('显示昵称');
    await user.clear(input);
    await user.type(input, '站务小莲');
    await user.click(screen.getByRole('button', { name: '保存昵称' }));

    await waitFor(() => {
      expect(patchBody).toEqual({ nickname: '站务小莲' });
    });
    expect(useAuthStore.getState().admin?.nickname).toBe('站务小莲');
    expect(runtime.noopChannel.postProfile).toHaveBeenCalledWith({
      ...MOCK_ADMIN,
      nickname: '站务小莲',
    });
  });
});
