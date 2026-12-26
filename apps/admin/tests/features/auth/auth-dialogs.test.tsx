import { toast } from '@heroui/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppShell } from '@/app/AppShell';
import * as authRefresh from '@/features/auth/auth-refresh';
import { useAuthStore } from '@/features/auth/auth.store';
import { ChangePasswordDialog } from '@/features/auth/ChangePasswordDialog';
import { LoginPage } from '@/features/auth/LoginPage';
import { MemberMenu } from '@/features/auth/MemberMenu';
import { ProfileDialog } from '@/features/auth/ProfileDialog';
import { uploadEngine } from '@/features/upload/engine';
import { resetOrpcAuthForTests } from '@/lib/orpc/client';
import { createAppQueryClient } from '@/lib/query-client';
import { useUiStore } from '@/stores/ui.store';
import type { AuthAdmin, AuthTokenResponse } from '@moelian/contracts/auth';
import { APP_ERRORS } from '@moelian/contracts/errors';

import { renderWithAppRouter } from '../../router-test-helpers';
import {
  jsonResponse,
  MOCK_ADMIN,
  orpcErrorResponse,
  setupTestAuthRuntime,
} from './auth-test-helpers';

vi.mock('react-easy-crop', () => ({
  default: ({
    onCropComplete,
  }: {
    onCropComplete?: (
      area: { x: number; y: number; width: number; height: number },
      areaPixels: { x: number; y: number; width: number; height: number },
    ) => void;
  }) => (
    <div
      ref={(node) => {
        if (node !== null && node.dataset.reported !== 'true') {
          node.dataset.reported = 'true';
          onCropComplete?.(
            { x: 0, y: 0, width: 100, height: 100 },
            { x: 0, y: 0, width: 120, height: 120 },
          );
        }
      }}
      data-testid="mock-easy-cropper"
    />
  ),
}));

const parseJsonBody = (init?: RequestInit): unknown =>
  typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;

describe('LoginPage', () => {
  beforeEach(() => {
    resetOrpcAuthForTests();
    authRefresh.resetAuthRefreshRuntimeForTests();
    useAuthStore.getState().reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    resetOrpcAuthForTests();
    authRefresh.resetAuthRefreshRuntimeForTests();
    useAuthStore.getState().reset();
  });

  it('空表单提交展示字段级校验错误且不调用接口', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);
    const onLoginSuccess = vi.fn<(response: AuthTokenResponse) => void>();

    render(<LoginPage onLoginSuccess={onLoginSuccess} />);

    await user.click(screen.getByRole('button', { name: '登录' }));

    expect(screen.getByText('用户名不能为空')).toBeTruthy();
    expect(screen.getByText('密码不能为空')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onLoginSuccess).not.toHaveBeenCalled();
  });

  it('401 INVALID_CREDENTIALS 在表单内提示且零续期调用，支持密码显隐切换', async () => {
    const user = userEvent.setup();
    const refreshSpy = vi.spyOn(authRefresh, 'refreshSession');
    const fetchMock = vi.fn<typeof fetch>(async () => orpcErrorResponse('INVALID_CREDENTIALS'));
    vi.stubGlobal('fetch', fetchMock);

    render(<LoginPage onLoginSuccess={vi.fn<(response: AuthTokenResponse) => void>()} />);

    const passwordInput = screen.getByLabelText('密码');
    expect(passwordInput.getAttribute('type')).toBe('password');

    await user.click(screen.getByRole('button', { name: '显示密码' }));
    expect(passwordInput.getAttribute('type')).toBe('text');

    await user.type(screen.getByLabelText('用户名'), 'studio_admin');
    await user.type(passwordInput, 'WrongPass1');
    await user.click(screen.getByRole('button', { name: '登录' }));

    expect(await screen.findByText(APP_ERRORS.INVALID_CREDENTIALS.message)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(refreshSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['defined: true', true],
    ['defined: false', false],
  ] as const)('429 TOO_MANY_REQUESTS（%s）展示真源限流文案', async (_label, defined) => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => orpcErrorResponse('TOO_MANY_REQUESTS', { defined })),
    );

    render(<LoginPage onLoginSuccess={vi.fn<(response: AuthTokenResponse) => void>()} />);

    await user.type(screen.getByLabelText('用户名'), 'studio_admin');
    await user.type(screen.getByLabelText('密码'), 'Password1');
    await user.click(screen.getByRole('button', { name: '登录' }));

    expect(await screen.findByText(APP_ERRORS.TOO_MANY_REQUESTS.message)).toBeTruthy();
  });

  it('403 ADMIN_DISABLED 在表单内提示停用文案', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => orpcErrorResponse('ADMIN_DISABLED')),
    );

    render(<LoginPage onLoginSuccess={vi.fn<(response: AuthTokenResponse) => void>()} />);

    await user.type(screen.getByLabelText('用户名'), 'disabled_admin');
    await user.type(screen.getByLabelText('密码'), 'Password1');
    await user.click(screen.getByRole('button', { name: '登录' }));

    expect(await screen.findByText(APP_ERRORS.ADMIN_DISABLED.message)).toBeTruthy();
  });

  it('登录成功经会话协调器写入内存 Store、广播跨 Tab 会话、提示欢迎并执行回跳回调', async () => {
    const user = userEvent.setup();
    const runtime = setupTestAuthRuntime();
    const response: AuthTokenResponse = {
      accessToken: 'fresh-access-token',
      admin: MOCK_ADMIN,
    };
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(response));
    vi.stubGlobal('fetch', fetchMock);
    const toastSuccessSpy = vi.spyOn(toast, 'success');
    const onLoginSuccess = vi.fn<(res: AuthTokenResponse) => void>();

    render(<LoginPage onLoginSuccess={onLoginSuccess} />);

    await user.type(screen.getByLabelText('用户名'), '  studio_admin  ');
    await user.type(screen.getByLabelText('密码'), 'Password1');
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(onLoginSuccess).toHaveBeenCalledWith(response);
    });
    expect(parseJsonBody(fetchMock.mock.calls[0]?.[1])).toEqual({
      username: 'studio_admin',
      password: 'Password1',
    });
    expect(useAuthStore.getState().authStatus).toBe('authenticated');
    expect(useAuthStore.getState().accessToken).toBe('fresh-access-token');
    expect(runtime.noopChannel.postSession).toHaveBeenCalledWith('fresh-access-token', MOCK_ADMIN);
    expect(toastSuccessSpy).toHaveBeenCalledWith('欢迎回来，编辑小莲');
  });

  it('开发态配置 VITE_DEV_ENV_BADGE=sit 时登录页渲染环境徽章，local 或未配置时不渲染', () => {
    vi.stubEnv('VITE_DEV_ENV_BADGE', 'sit');
    const { unmount } = render(
      <LoginPage onLoginSuccess={vi.fn<(response: AuthTokenResponse) => void>()} />,
    );
    expect(screen.getByTestId('dev-env-badge').textContent).toContain('SIT');
    unmount();

    vi.stubEnv('VITE_DEV_ENV_BADGE', 'local');
    render(<LoginPage onLoginSuccess={vi.fn<(response: AuthTokenResponse) => void>()} />);
    expect(screen.queryByTestId('dev-env-badge')).toBeNull();
  });

  it('登录页品牌区展示小橙子图标而非字母 M 占位', () => {
    const { container } = render(
      <LoginPage onLoginSuccess={vi.fn<(response: AuthTokenResponse) => void>()} />,
    );

    const brandIcon = container.querySelector('img[src="/favicon-96x96.png"]');
    expect(brandIcon).not.toBeNull();
    expect(screen.queryByText('M')).toBeNull();
  });
});

const renderWithIsolatedQueryClient = (ui: ReactElement) => {
  const client = createAppQueryClient();
  const result = render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
  return {
    ...result,
    client,
    rerender: (nextUi: ReactElement) =>
      result.rerender(<QueryClientProvider client={client}>{nextUi}</QueryClientProvider>),
  };
};

describe('ProfileDialog', () => {
  beforeEach(() => {
    resetOrpcAuthForTests();
    authRefresh.resetAuthRefreshRuntimeForTests();
    useAuthStore.getState().setSession('active-token', MOCK_ADMIN);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    resetOrpcAuthForTests();
    authRefresh.resetAuthRefreshRuntimeForTests();
    useAuthStore.getState().reset();
  });

  it('修改昵称调用 PATCH /auth/me（不传 avatarId）、更新 Store 并经协调器广播给兄弟 Tab', async () => {
    const user = userEvent.setup();
    const runtime = setupTestAuthRuntime();
    const updatedAdmin: AuthAdmin = { ...MOCK_ADMIN, nickname: '主笔小莲' };
    const fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(updatedAdmin));
    vi.stubGlobal('fetch', fetchMock);
    const toastSuccessSpy = vi.spyOn(toast, 'success');
    const onOpenChange = vi.fn<(open: boolean) => void>();

    renderWithIsolatedQueryClient(<ProfileDialog isOpen onOpenChange={onOpenChange} />);

    const nicknameInput = screen.getByLabelText('显示昵称');
    await user.clear(nicknameInput);
    await user.type(nicknameInput, '主笔小莲');
    await user.click(screen.getByRole('button', { name: '保存资料' }));

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(parseJsonBody(fetchMock.mock.calls[0]?.[1])).toEqual({ nickname: '主笔小莲' });
    expect(useAuthStore.getState().admin).toEqual(updatedAdmin);
    expect(runtime.noopChannel.postProfile).toHaveBeenCalledWith(updatedAdmin);
    expect(toastSuccessSpy).toHaveBeenCalledWith('个人资料已更新');
  });

  it('支持撤销清除头像，选择或拖入图片后裁剪，仅保存时上传', async () => {
    const user = userEvent.setup();
    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:avatar-preview');
    const revokeUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const croppedFile = new File(['webp'], 'avatar-cropped.webp', { type: 'image/webp' });
    vi.spyOn(uploadEngine, 'prepareAsset').mockResolvedValue({
      file: croppedFile,
      width: 512,
      height: 512,
      ext: 'webp',
      mimeType: 'image/webp',
      size: croppedFile.size,
    });
    const uploadSpy = vi
      .spyOn(uploadEngine, 'uploadAsset')
      .mockResolvedValue({ resourceId: 88, url: 'https://cos.test/avatar-put' });

    const clearedAdmin: AuthAdmin = { ...MOCK_ADMIN, avatarUrl: null };
    const swappedAdmin: AuthAdmin = {
      ...MOCK_ADMIN,
      avatarUrl: 'https://cdn.moelian.test/new-avatar.webp',
    };
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse(clearedAdmin))
      .mockResolvedValueOnce(jsonResponse(swappedAdmin));
    vi.stubGlobal('fetch', fetchMock);
    const onOpenChange = vi.fn<(open: boolean) => void>();

    const { rerender } = renderWithIsolatedQueryClient(
      <ProfileDialog isOpen onOpenChange={onOpenChange} />,
    );

    await user.click(screen.getByRole('button', { name: '清除头像' }));
    expect(screen.getByRole('button', { name: '撤销清除' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '撤销清除' }));
    expect(screen.getByRole('button', { name: '清除头像' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: '清除头像' }));
    await user.click(screen.getByRole('button', { name: '保存资料' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
    expect(parseJsonBody(fetchMock.mock.calls[0]?.[1])).toEqual({
      nickname: '编辑小莲',
      avatarId: null,
    });
    expect(uploadSpy).not.toHaveBeenCalled();

    rerender(<ProfileDialog isOpen={false} onOpenChange={onOpenChange} />);
    rerender(<ProfileDialog isOpen onOpenChange={onOpenChange} />);

    const fileInput = screen.getByLabelText('选择头像文件');
    await user.upload(fileInput, new File(['raw-1'], 'raw1.png', { type: 'image/png' }));
    expect(await screen.findByRole('heading', { name: '裁剪头像' })).toBeTruthy();
    const cancelButtons = screen.getAllByRole('button', { name: '取消' });
    const cropCancelBtn = cancelButtons.at(-1);
    expect(cropCancelBtn).toBeDefined();
    if (cropCancelBtn !== undefined) {
      await user.click(cropCancelBtn);
    }
    expect(uploadSpy).not.toHaveBeenCalled();

    fireEvent.drop(screen.getByTestId('profile-avatar-dropzone'), {
      dataTransfer: {
        types: ['Files'],
        files: [new File(['raw-2'], 'raw2.png', { type: 'image/png' })],
      },
    });
    expect(await screen.findByRole('heading', { name: '裁剪头像' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '确认裁剪' }));

    // 裁剪确认后尚未点击“保存资料”，绝不提前触发直传。
    expect(uploadSpy).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: '保存资料' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });
    expect(uploadSpy).toHaveBeenCalledTimes(1);
    expect(uploadSpy.mock.calls[0]?.[0]).toBe(croppedFile);
    expect(uploadSpy.mock.calls[0]?.[1]?.kind).toBe('Avatar');
    expect(uploadSpy.mock.calls[0]?.[1]?.profile).toBe('adminAvatar');
    expect(typeof uploadSpy.mock.calls[0]?.[1]?.onProgress).toBe('function');
    expect(uploadSpy.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
    expect(parseJsonBody(fetchMock.mock.calls[1]?.[1])).toEqual({
      nickname: '编辑小莲',
      avatarId: 88,
    });
    expect(createUrlSpy).toHaveBeenCalled();
    expect(revokeUrlSpy).toHaveBeenCalled();
  });

  it('RESOURCE_INVALID 展示弹窗内联错误与危险提示，昵称非法时不触发头像上传', async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:avatar-preview');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const croppedFile = new File(['webp'], 'avatar-cropped.webp', { type: 'image/webp' });
    vi.spyOn(uploadEngine, 'prepareAsset').mockResolvedValue({
      file: croppedFile,
      width: 512,
      height: 512,
      ext: 'webp',
      mimeType: 'image/webp',
      size: croppedFile.size,
    });
    const uploadSpy = vi
      .spyOn(uploadEngine, 'uploadAsset')
      .mockResolvedValue({ resourceId: 88, url: 'https://cos.test/avatar-put' });
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => orpcErrorResponse('RESOURCE_INVALID')),
    );
    const toastDangerSpy = vi.spyOn(toast, 'danger');
    const onOpenChange = vi.fn<(open: boolean) => void>();

    renderWithIsolatedQueryClient(<ProfileDialog isOpen onOpenChange={onOpenChange} />);

    const fileInput = screen.getByLabelText('选择头像文件');
    await user.upload(fileInput, new File(['raw'], 'raw.png', { type: 'image/png' }));
    await user.click(await screen.findByRole('button', { name: '确认裁剪' }));

    const nicknameInput = screen.getByLabelText('显示昵称');
    await user.clear(nicknameInput);
    await user.click(screen.getByRole('button', { name: '保存资料' }));
    expect(uploadSpy).not.toHaveBeenCalled();
    expect(screen.getByText('昵称不能为空')).toBeTruthy();

    await user.type(nicknameInput, '新昵称');
    await user.click(screen.getByRole('button', { name: '保存资料' }));
    expect(await screen.findByText(APP_ERRORS.RESOURCE_INVALID.message)).toBeTruthy();
    expect(toastDangerSpy).toHaveBeenCalledWith(APP_ERRORS.RESOURCE_INVALID.message);
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });
});

describe('ChangePasswordDialog', () => {
  beforeEach(() => {
    useAuthStore.getState().setSession('keep-alive-token', MOCK_ADMIN);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    useAuthStore.getState().reset();
  });

  it('前端校验拦截弱密码、新旧密码相同与两次新密码不一致，不发送网络请求', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);

    render(<ChangePasswordDialog isOpen onOpenChange={vi.fn<(open: boolean) => void>()} />);

    await user.type(screen.getByLabelText('当前密码'), 'OldPass1');
    await user.type(screen.getByLabelText('新密码'), 'weak');
    await user.type(screen.getByLabelText('确认新密码'), 'Mismatch1');
    await user.click(screen.getByRole('button', { name: '确认修改' }));

    expect(screen.getByText('密码不能少于6个字符')).toBeTruthy();
    expect(screen.getByText('两次输入的新密码不一致')).toBeTruthy();

    await user.clear(screen.getByLabelText('新密码'));
    await user.type(screen.getByLabelText('新密码'), 'OldPass1');
    await user.clear(screen.getByLabelText('确认新密码'));
    await user.type(screen.getByLabelText('确认新密码'), 'OldPass1');
    await user.click(screen.getByRole('button', { name: '确认修改' }));

    expect(screen.getByText('新密码不能与当前密码相同')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('400 CURRENT_PASSWORD_INVALID 仅在弹窗内报错且完整保留当前登录态与令牌', async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => orpcErrorResponse('CURRENT_PASSWORD_INVALID')),
    );
    const onOpenChange = vi.fn<(open: boolean) => void>();

    render(<ChangePasswordDialog isOpen onOpenChange={onOpenChange} />);

    await user.type(screen.getByLabelText('当前密码'), 'WrongOld1');
    await user.type(screen.getByLabelText('新密码'), 'NewPass123');
    await user.type(screen.getByLabelText('确认新密码'), 'NewPass123');
    await user.click(screen.getByRole('button', { name: '确认修改' }));

    expect(await screen.findByText(APP_ERRORS.CURRENT_PASSWORD_INVALID.message)).toBeTruthy();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
    expect(useAuthStore.getState().authStatus).toBe('authenticated');
    expect(useAuthStore.getState().accessToken).toBe('keep-alive-token');
  });

  it('修改密码成功（204）关闭弹窗并提示其他设备已自动失效', async () => {
    const user = userEvent.setup();
    const fetchMock = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    const toastSuccessSpy = vi.spyOn(toast, 'success');
    const onOpenChange = vi.fn<(open: boolean) => void>();

    render(<ChangePasswordDialog isOpen onOpenChange={onOpenChange} />);

    await user.type(screen.getByLabelText('当前密码'), 'OldPass1');
    await user.type(screen.getByLabelText('新密码'), 'NewPass123');
    await user.type(screen.getByLabelText('确认新密码'), 'NewPass123');
    await user.click(screen.getByRole('button', { name: '确认修改' }));

    await waitFor(() => {
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
    expect(parseJsonBody(fetchMock.mock.calls[0]?.[1])).toEqual({
      currentPassword: 'OldPass1',
      newPassword: 'NewPass123',
    });
    expect(toastSuccessSpy).toHaveBeenCalledWith('密码修改成功，其他设备登录已自动失效');
    expect(useAuthStore.getState().authStatus).toBe('authenticated');
  });
});

describe('MemberMenu', () => {
  beforeEach(() => {
    useUiStore.setState({ sidebarCollapsed: false });
    useAuthStore.getState().setSession('active-token', MOCK_ADMIN);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    useAuthStore.getState().reset();
    useUiStore.setState({ sidebarCollapsed: false });
  });

  it('按受控 collapsed 适配展开/折叠态，并向壳层发出打开资料、改密意图及触发退出登录', async () => {
    const user = userEvent.setup();
    const logoutSpy = vi.spyOn(authRefresh, 'logoutSession').mockResolvedValue();
    const onOpenProfile = vi.fn<() => void>();
    const onOpenPassword = vi.fn<() => void>();

    const { rerender } = render(
      <MemberMenu
        collapsed={false}
        onOpenPassword={onOpenPassword}
        onOpenProfile={onOpenProfile}
      />,
    );
    expect(screen.getByText('编辑小莲')).toBeTruthy();
    expect(screen.getByText('@studio_admin')).toBeTruthy();

    rerender(
      <MemberMenu collapsed onOpenPassword={onOpenPassword} onOpenProfile={onOpenProfile} />,
    );
    expect(screen.queryByText('@studio_admin')).toBeNull();

    rerender(
      <MemberMenu
        collapsed={false}
        onOpenPassword={onOpenPassword}
        onOpenProfile={onOpenProfile}
      />,
    );

    await user.click(screen.getByRole('button', { name: '当前站务成员菜单' }));
    await user.click(await screen.findByRole('menuitem', { name: '个人资料' }));
    expect(onOpenProfile).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: '当前站务成员菜单' }));
    await user.click(await screen.findByRole('menuitem', { name: '修改密码' }));
    expect(onOpenPassword).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: '当前站务成员菜单' }));
    await user.click(await screen.findByRole('menuitem', { name: '退出登录' }));
    expect(logoutSpy).toHaveBeenCalledTimes(1);
  });

  it('桌面端侧栏折叠时，AppShell 移动端抽屉内 MemberMenu 仍强制展开并先收起抽屉再打开顶层弹窗', async () => {
    const user = userEvent.setup();
    useUiStore.setState({ sidebarCollapsed: true });
    const onOpenProfile = vi.fn<() => void>();

    renderWithAppRouter(
      <AppShell
        activePath="/"
        renderMemberSlot={({ collapsed, closeMobileDrawer }) => (
          <MemberMenu
            collapsed={collapsed}
            onOpenPassword={vi.fn<() => void>()}
            onOpenProfile={() => {
              closeMobileDrawer();
              onOpenProfile();
            }}
          />
        )}
        title="今日书房"
      >
        <div>内容</div>
      </AppShell>,
    );

    // 桌面侧栏折叠态不展示 @studio_admin；打开移动端抽屉后应始终以展开态渲染完整成员卡。
    await screen.findByRole('button', { name: '打开导航菜单' });
    expect(screen.queryByText('@studio_admin')).toBeNull();
    await user.click(screen.getByRole('button', { name: '打开导航菜单' }));
    expect(await screen.findByText('@studio_admin')).toBeTruthy();

    const triggers = screen.getAllByRole('button', { name: '当前站务成员菜单' });
    const mobileTrigger = triggers.at(-1);
    expect(mobileTrigger).toBeDefined();
    if (mobileTrigger !== undefined) {
      await user.click(mobileTrigger);
    }
    await user.click(await screen.findByRole('menuitem', { name: '个人资料' }));
    expect(onOpenProfile).toHaveBeenCalledTimes(1);
  });
});
