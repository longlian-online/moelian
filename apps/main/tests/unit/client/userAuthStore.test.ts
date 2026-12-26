// @vitest-environment happy-dom
import { ORPCError } from '@orpc/client';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { UserProfile } from '@moelian/contracts/user';
import { useUserAccountDialogStore } from '~/stores/user-account-dialog';
import { useUserAuthStore } from '~/stores/user-auth';

const { apiMock, notifyMock, subscribeMock, closeMock } = vi.hoisted(() => ({
  apiMock: {
    auth: {
      session:
        vi.fn<
          (_input?: unknown, options?: { signal?: AbortSignal }) => Promise<UserProfile | null>
        >(),
      login: vi.fn<() => Promise<UserProfile>>(),
      logout: vi.fn<() => Promise<void>>(),
      register: vi.fn<() => Promise<UserProfile>>(),
      sendCode: vi.fn<() => Promise<{ resendAfterSeconds: number }>>(),
      checkRegistration: vi.fn<() => Promise<{ email: boolean }>>(),
      changePassword: vi.fn<() => Promise<void>>(),
      resetPassword: vi.fn<() => Promise<void>>(),
    },
    updateProfile: vi.fn<() => Promise<UserProfile>>(),
    deleteAccount: vi.fn<() => Promise<void>>(),
  },
  notifyMock: vi.fn<() => void>(),
  subscribeMock: vi.fn<(onChange: () => void) => () => void>(),
  closeMock: vi.fn<() => void>(),
}));

vi.mock('~/composables/useUserApi', () => ({
  useUserApi: () => apiMock,
}));

vi.mock('~/lib/account/auth-channel', () => ({
  createUserAuthChannel: () => ({
    notify: notifyMock,
    subscribe: subscribeMock,
    close: closeMock,
  }),
}));

const deferred = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const READER: UserProfile = {
  id: 7,
  nickname: '花间墨莲',
  email: 'reader@example.com',
};

describe('useUserAuthStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    subscribeMock.mockReturnValue(() => {});
  });

  it('单飞合并并发 refresh，并在成功后同步 user 与派生 getter', async () => {
    const pending = deferred<UserProfile | null>();
    apiMock.auth.session.mockReturnValueOnce(pending.promise);

    const store = useUserAuthStore();
    expect(store.hydrated).toBe(false);
    const first = store.refresh();
    const second = store.refresh();

    expect(store.loading).toBe(true);
    expect(apiMock.auth.session).toHaveBeenCalledTimes(1);

    pending.resolve(READER);
    const [r1, r2] = await Promise.all([first, second]);

    expect(r1).toEqual(READER);
    expect(r2).toEqual(READER);
    expect(store.loading).toBe(false);
    expect(store.hydrated).toBe(true);
    expect(store.isLoggedIn).toBe(true);
  });

  it('在途后台 refresh 晚到时不会把刚完成的 logout 或 updateProfile 覆写回旧状态', async () => {
    const staleRefresh = deferred<UserProfile | null>();
    let capturedSignal: AbortSignal | undefined;
    apiMock.auth.session.mockImplementationOnce((_input, options) => {
      capturedSignal = options?.signal;
      return staleRefresh.promise;
    });
    apiMock.auth.logout.mockResolvedValueOnce();

    const store = useUserAuthStore();
    store.user = READER;

    const refreshTask = store.refresh({ silent: true });
    await store.logout();

    expect(capturedSignal?.aborted).toBe(true);
    expect(store.user).toBeNull();

    staleRefresh.resolve(READER);
    await refreshTask;
    expect(store.user).toBeNull();

    const staleProfileRefresh = deferred<UserProfile | null>();
    const updatedProfile: UserProfile = { ...READER, nickname: '新昵称' };
    apiMock.auth.session.mockReturnValueOnce(staleProfileRefresh.promise);
    apiMock.updateProfile.mockResolvedValueOnce(updatedProfile);

    store.user = READER;
    const secondRefresh = store.refresh({ silent: true });
    await store.updateProfile({ nickname: '新昵称' });
    staleProfileRefresh.resolve(READER);
    await secondRefresh;

    expect(store.user).toEqual(updatedProfile);
  });

  it('logout 遇 401 视为幂等退出成功，遇网络或服务端错误保留本地登录态并抛错', async () => {
    const store = useUserAuthStore();
    store.user = READER;

    apiMock.auth.logout.mockRejectedValueOnce(new Error('network down'));
    await expect(store.logout()).rejects.toThrow('network down');
    expect(store.user).toEqual(READER);
    expect(notifyMock).not.toHaveBeenCalled();

    apiMock.auth.logout.mockRejectedValueOnce(new ORPCError('UNAUTHORIZED', { message: '未授权' }));
    await expect(store.logout()).resolves.toBeUndefined();
    expect(store.user).toBeNull();
    expect(notifyMock).toHaveBeenCalledTimes(1);
  });

  it('受保护写操作遇 401 时清理本地会话并广播，resetPassword 完成后同样清理本地会话', async () => {
    const store = useUserAuthStore();
    store.user = READER;

    apiMock.updateProfile.mockRejectedValueOnce(new ORPCError('UNAUTHORIZED'));
    await expect(store.updateProfile({ nickname: '失效态' })).rejects.toBeInstanceOf(ORPCError);
    expect(store.user).toBeNull();
    expect(notifyMock).toHaveBeenCalledTimes(1);

    store.user = READER;
    apiMock.auth.resetPassword.mockResolvedValueOnce();
    await store.resetPassword({
      email: READER.email,
      code: '123456',
      newPassword: 'NewPassword1!',
    });
    expect(store.user).toBeNull();
    expect(notifyMock).toHaveBeenCalledTimes(2);

    store.user = READER;
    expect(store.invalidateSessionOnUnauthorized(new Error('network'))).toBe(false);
    expect(store.user).toEqual(READER);
    expect(store.invalidateSessionOnUnauthorized(new ORPCError('UNAUTHORIZED'))).toBe(true);
    expect(store.user).toBeNull();
    expect(notifyMock).toHaveBeenCalledTimes(3);
  });

  it('setAvatar 更新头像会即时同步并广播，忽略不匹配的用户 ID', () => {
    const store = useUserAuthStore();
    store.user = READER;

    const avatarUrl = 'https://cdn.example.com/Avatar/a.webp';
    store.setAvatar(999, avatarUrl);
    expect(store.user.avatarUrl).toBeUndefined();
    expect(notifyMock).not.toHaveBeenCalled();

    store.setAvatar(READER.id, avatarUrl);
    expect(store.user.avatarUrl).toBe(avatarUrl);
    expect(notifyMock).toHaveBeenCalledTimes(1);
  });
});

describe('useUserAccountDialogStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('打开弹窗记录视图与按需挂载标记，关闭后保留挂载标记并在归还焦点后释放引用', () => {
    const store = useUserAccountDialogStore();
    const button = document.createElement('button');
    document.body.append(button);
    const focusSpy = vi.spyOn(button, 'focus');

    expect(store.hasOpened).toBe(false);
    expect(store.open).toBe(false);

    store.openDialog('register', button);
    expect(store.open).toBe(true);
    expect(store.hasOpened).toBe(true);
    expect(store.view).toBe('register');

    store.closeDialog();
    expect(store.open).toBe(false);
    expect(store.hasOpened).toBe(true);

    store.restoreFocus();
    expect(focusSpy).toHaveBeenCalledTimes(1);

    store.restoreFocus();
    expect(focusSpy).toHaveBeenCalledTimes(1);
    button.remove();
  });
});
