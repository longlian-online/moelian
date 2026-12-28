import { toast } from '@heroui/react';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AdminsPage } from '@/features/admins/AdminsPage';
import { ADMINS_PAGE_LIMIT, AdminsSearchSchema } from '@/features/admins/search';
import * as authRefresh from '@/features/auth/auth-refresh';
import { useAuthStore } from '@/features/auth/auth.store';
import { resetOrpcAuthForTests } from '@/lib/orpc/client';
import { queryClient } from '@/lib/query-client';
import { useConfirmStore } from '@/stores/confirm.store';
import type { AdminListItem } from '@moelian/contracts/admin';
import { APP_ERRORS } from '@moelian/contracts/errors';

import { renderAdminPage } from '../../router-test-helpers';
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

const renderAdminsView = (initialUrl = '/admins') =>
  renderAdminPage({
    route: 'admins',
    component: AdminsPage,
    initialUrl,
  });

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

describe('AdminsSearchSchema', () => {
  it('校验合法 status 与 q（含数字与布尔），并将非法值回退默认值', () => {
    expect(ADMINS_PAGE_LIMIT).toBe(100);
    expect(AdminsSearchSchema.parse({ status: 'Active', q: '  editor  ' })).toEqual({
      status: 'Active',
      q: 'editor',
    });
    expect(AdminsSearchSchema.parse({ q: 123 })).toEqual({
      status: 'all',
      q: '123',
    });
    expect(AdminsSearchSchema.parse({ q: true })).toEqual({
      status: 'all',
      q: 'true',
    });
    expect(AdminsSearchSchema.parse({ status: 'SuperAdmin', q: 'x'.repeat(101) })).toEqual({
      status: 'all',
      q: undefined,
    });
  });
});

describe('AdminsPage', () => {
  it('彻底无 Role/角色展示；当前账号更多菜单直达个人资料与修改密码，其他成员菜单收敛启停/重置/删除', async () => {
    const user = userEvent.setup();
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

    expect(screen.queryByText('角色')).toBeNull();
    expect(screen.queryByText('SuperAdmin')).toBeNull();
    expect(screen.getByRole('button', { name: '编辑成员 编辑小莲 昵称' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '成员 编辑小莲 更多操作' }));
    expect(await screen.findByRole('menuitem', { name: '个人资料' })).toBeTruthy();
    expect(screen.getByRole('menuitem', { name: '修改密码' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: '停用账号' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: '重置密码' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: '删除成员' })).toBeNull();

    await user.click(screen.getByRole('menuitem', { name: '个人资料' }));
    expect(await screen.findByRole('heading', { name: '个人资料' })).toBeTruthy();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }));
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: '个人资料' })).toBeNull();
    });

    await user.click(screen.getByRole('button', { name: '成员 编辑小莲 更多操作' }));
    await user.click(await screen.findByRole('menuitem', { name: '修改密码' }));
    expect(await screen.findByRole('heading', { name: '修改密码' })).toBeTruthy();
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }));
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: '修改密码' })).toBeNull();
    });

    await user.click(screen.getByRole('button', { name: '成员 编辑小雪 更多操作' }));
    const disablePeer = await screen.findByRole('menuitem', { name: '停用账号' });
    const deletePeer = screen.getByRole('menuitem', { name: '删除成员' });
    expect(disablePeer.getAttribute('aria-disabled')).toBeNull();
    expect(deletePeer.getAttribute('aria-disabled')).toBeNull();
  });

  it('全站仅剩 1 名 Active 成员时（即使带搜索过滤）在更多菜单中准确禁用停用与删除并展示护栏说明', async () => {
    const user = userEvent.setup();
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

    renderAdminsView('/admins?status=Active&q=alice');
    expect(await screen.findByText('编辑小雪')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '成员 编辑小雪 更多操作' }));
    const disablePeer = await screen.findByRole('menuitem', { name: '停用账号' });
    const deletePeer = screen.getByRole('menuitem', { name: '删除成员' });
    expect(disablePeer.getAttribute('aria-disabled')).toBe('true');
    expect(deletePeer.getAttribute('aria-disabled')).toBe('true');
    expect(screen.getAllByText(APP_ERRORS.LAST_ACTIVE_ADMIN_REQUIRED.message)).toHaveLength(2);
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

    await user.click(screen.getByRole('button', { name: '成员 编辑小雪 更多操作' }));
    await user.click(await screen.findByRole('menuitem', { name: '重置密码' }));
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
