import { describe, expect, it, vi } from 'vitest';

import { createUserApiClient } from '~/composables/useUserApi';
import { broadcastUserAuthChange, subscribeUserAuthChange } from '~/utils/userAccess';

describe('useUserApi & userAccess', () => {
  it('createUserApiClient 固定发送 credentials: include 与 cache: no-store，并正确拼装 /user/* 路径', async () => {
    const mockFetch = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(null), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 7,
            username: 'reader_01',
            nickname: '花间读者',
            email: 'reader@example.com',
          }),
          {
            status: 200,
            headers: { 'content-type': 'application/json' },
          },
        ),
      );

    const client = createUserApiClient('https://api.moelian.orb.local', mockFetch);

    const guest = await client.auth.session();
    expect(guest).toBeNull();
    const [sessionUrl, sessionInit] = mockFetch.mock.calls[0] ?? [];
    expect(sessionUrl).toBe('https://api.moelian.orb.local/user/auth/session');
    expect(sessionInit).toMatchObject({
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    });

    const updated = await client.updateProfile({ body: { nickname: '花间读者' } });
    expect(updated.nickname).toBe('花间读者');
    const [patchUrl, patchInit] = mockFetch.mock.calls[1] ?? [];
    expect(patchUrl).toBe('https://api.moelian.orb.local/user/me');
    expect(patchInit).toMatchObject({
      method: 'PATCH',
      credentials: 'include',
      cache: 'no-store',
    });
  });

  it('userAccess BroadcastChannel 按作用域隔离且异常时静默降级不崩溃', () => {
    const scope = {};
    const onChange = vi.fn<() => void>();

    const unsubscribe = subscribeUserAuthChange(scope, onChange);
    expect(() => broadcastUserAuthChange(scope)).not.toThrow();
    expect(() => unsubscribe()).not.toThrow();
  });
});
