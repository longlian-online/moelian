import { beforeEach, describe, expect, it } from 'vitest';

import { useAuthStore } from '@/features/auth/auth.store';
import type { AuthAdmin } from '@moelian/contracts/auth';

const MOCK_ADMIN: AuthAdmin = {
  id: 1,
  username: 'studio_editor',
  nickname: '编辑小莲',
  avatarUrl: 'https://cdn.moelian.test/avatar.webp',
};

describe('useAuthStore', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    useAuthStore.getState().reset();
  });

  it('初始态为 unknown 且全程零 Web Storage 写入', () => {
    const initial = useAuthStore.getState();
    expect(initial.authStatus).toBe('unknown');
    expect(initial.accessToken).toBeNull();
    expect(initial.admin).toBeNull();

    initial.setSession('access-token-1', MOCK_ADMIN);
    expect(useAuthStore.getState().authStatus).toBe('authenticated');
    expect(useAuthStore.getState().accessToken).toBe('access-token-1');
    expect(useAuthStore.getState().admin).toEqual(MOCK_ADMIN);

    useAuthStore.getState().updateAdmin({ ...MOCK_ADMIN, nickname: '小莲改名' });
    expect(useAuthStore.getState().admin?.nickname).toBe('小莲改名');

    useAuthStore.getState().clearSession();
    expect(useAuthStore.getState().authStatus).toBe('unauthenticated');
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(useAuthStore.getState().admin).toBeNull();

    expect(localStorage.length).toBe(0);
    expect(sessionStorage.length).toBe(0);
  });

  it('updateAdmin 仅在已认证态生效，未登录或未知态忽略更新', () => {
    useAuthStore.getState().updateAdmin(MOCK_ADMIN);
    expect(useAuthStore.getState().authStatus).toBe('unknown');
    expect(useAuthStore.getState().admin).toBeNull();

    useAuthStore.getState().clearSession('unauthenticated');
    useAuthStore.getState().updateAdmin(MOCK_ADMIN);
    expect(useAuthStore.getState().authStatus).toBe('unauthenticated');
    expect(useAuthStore.getState().admin).toBeNull();
  });

  it('clearSession 支持显式指定目标态，reset 恢复 unknown', () => {
    useAuthStore.getState().setSession('token-1', MOCK_ADMIN);
    useAuthStore.getState().clearSession('unknown');
    expect(useAuthStore.getState().authStatus).toBe('unknown');
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(useAuthStore.getState().admin).toBeNull();

    useAuthStore.getState().setSession('token-2', MOCK_ADMIN);
    useAuthStore.getState().reset();
    expect(useAuthStore.getState().authStatus).toBe('unknown');
    expect(useAuthStore.getState().accessToken).toBeNull();
    expect(useAuthStore.getState().admin).toBeNull();
  });
});
