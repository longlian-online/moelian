import { describe, expect, it, vi } from 'vitest';

import { createUserApiClient } from '~/composables/usePublicApi';
import { createUserSession } from '~/composables/useUserAuth';
import { USER_RENEW_AHEAD_MS } from '~/utils/userAccess';

const profile = { id: 3, username: 'reader' };
const login = { identifier: profile.username, password: 'test-phrase' };
const auth = { user: profile, expiresIn: 900 };
const fixture = () => {
  const fetcher = vi.fn<typeof fetch>();
  const api = createUserApiClient('https://api.example.com', fetcher);
  return { api, fetcher, session: createUserSession(api) };
};
const unauthorized = () =>
  Response.json({ defined: true, code: 'UNAUTHORIZED', message: '未授权访问' }, { status: 401 });

describe('用户双 Cookie', () => {
  it('首次打开的游客只检查一次会话，不调用续签', async () => {
    const { session, fetcher } = fixture();
    fetcher.mockResolvedValueOnce(Response.json(null));
    await session.refresh();
    await session.refresh();
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      'https://api.example.com/user/auth/session',
      expect.objectContaining({ credentials: 'include' }),
    );
    expect(session.nextCheck.value).toBeNull();
  });
  it('登录后提前 30 秒安排续签，退出后停止定时检查', async () => {
    const { session, fetcher } = fixture();
    fetcher.mockResolvedValueOnce(Response.json(auth));
    const before = Date.now();
    await session.login(login);
    await session.refresh();
    expect(session.user.value).toEqual(profile);
    expect(session.nextCheck.value).toBeGreaterThanOrEqual(before + 900000 - USER_RENEW_AHEAD_MS);
    fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await session.logout();
    expect(session.user.value).toBeNull();
    expect(session.nextCheck.value).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [, init] of fetcher.mock.calls) {
      expect(init?.credentials).toBe('include');
      expect(new Headers(init?.headers).has('authorization')).toBe(false);
    }
  });

  it('刷新页面通过 Cookie 获取剩余时间，公开查重不带 Cookie', async () => {
    const { api, session, fetcher } = fixture();
    fetcher.mockResolvedValueOnce(Response.json({ ...auth, expiresIn: 50 }));
    await session.refresh();
    await session.refresh();
    expect(session.user.value).toEqual(profile);
    expect(session.nextCheck.value).toBeLessThanOrEqual(Date.now() + 20000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const first = fetcher.mock.calls[0]?.[1];
    expect(first?.credentials).toBe('include');
    expect(new Headers(first?.headers).has('authorization')).toBe(false);
    fetcher.mockResolvedValueOnce(Response.json({ username: false, email: false }));
    await api.checkRegistration({ body: { username: profile.username } });
    expect(fetcher.mock.lastCall?.[1]?.credentials).toBe('omit');
  });

  it('临期并发检查合并，跨页退出通知能清理当前用户', async () => {
    const { session, fetcher } = fixture();
    fetcher
      .mockResolvedValueOnce(Response.json({ ...auth, expiresIn: 10 }))
      .mockResolvedValueOnce(Response.json(auth));
    await Promise.all([session.refresh(), session.refresh(), session.refresh()]);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.lastCall?.[0]).toBe('https://api.example.com/user/auth/refresh');
    expect(session.user.value).toEqual(profile);
    fetcher.mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(unauthorized());
    await session.refresh(true);
    expect(session.user.value).toBeNull();
  });

  it('过期时只续签一次，失败后游客聚焦不会重复请求', async () => {
    const { session, fetcher } = fixture();
    fetcher.mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(unauthorized());
    await session.refresh();
    await session.refresh();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.lastCall?.[0]).toBe('https://api.example.com/user/auth/refresh');
    expect(session.user.value).toBeNull();
  });

  it('登录失败不会续签，断网保留原有资料并安排重试', async () => {
    const { session, fetcher } = fixture();
    fetcher.mockResolvedValueOnce(unauthorized());
    await expect(session.login(login)).rejects.toBeDefined();
    expect(fetcher).toHaveBeenCalledTimes(1);
    fetcher.mockResolvedValueOnce(Response.json(auth));
    await session.login(login);
    fetcher.mockRejectedValueOnce(new TypeError('offline'));
    await session.refresh(true);
    expect(session.user.value).toEqual(profile);
    expect(session.nextCheck.value).toBeLessThanOrEqual(Date.now() + USER_RENEW_AHEAD_MS);
  });

  it('两个标签页同时唤醒，锁内重查后只轮换一次', async () => {
    const { api, fetcher } = fixture();
    let tail = Promise.resolve();
    const lock = (task: () => Promise<void>) => {
      tail = tail.then(task);
      return tail;
    };
    const firstTab = createUserSession(api, lock);
    const secondTab = createUserSession(api, lock);
    fetcher
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(Response.json(auth))
      .mockResolvedValueOnce(Response.json(auth));
    await Promise.all([firstTab.refresh(), secondTab.refresh()]);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      'https://api.example.com/user/auth/session',
      'https://api.example.com/user/auth/refresh',
      'https://api.example.com/user/auth/session',
    ]);
    expect(firstTab.user.value).toEqual(profile);
    expect(secondTab.user.value).toEqual(profile);
  });
});

it('改密使用 Cookie，原密码错误不退出，成功后取消续签并清空资料', async () => {
  const { session, fetcher } = fixture();
  fetcher.mockResolvedValueOnce(Response.json(auth));
  await session.login(login);
  const body = { currentPassword: login.password, newPassword: login.password + '1' };
  fetcher.mockResolvedValueOnce(
    Response.json({ defined: true, code: 'INVALID_CREDENTIALS', message: '错误' }, { status: 401 }),
  );
  await expect(session.changePassword(body)).rejects.toBeDefined();
  expect(session.user.value).toEqual(profile);
  fetcher.mockResolvedValueOnce(new Response(null, { status: 204 }));
  await session.changePassword(body);
  expect(fetcher.mock.lastCall?.[1]?.credentials).toBe('include');
  expect(session.user.value).toBeNull();
  expect(session.nextCheck.value).toBeNull();
});
