import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { resolveApiEndpoint } from '@/lib/env';
import { createAuthAwareFetch, orpc, orpcClient } from '@/lib/orpc';
import type { AuthAwareFetchOptions } from '@/lib/orpc';
import { createAppQueryClient } from '@/lib/query-client';

const resolveRequestUrl = (input: Parameters<typeof fetch>[0]): string => {
  if (typeof input === 'string') {
    return input;
  }
  return input instanceof URL ? input.href : input.url;
};

const CounterProbe = () => {
  const [count, setCount] = useState(0);
  return (
    <button type="button" onClick={() => setCount((prev) => prev + 1)}>
      count: {count}
    </button>
  );
};

describe('resolveApiEndpoint', () => {
  it('缺省或空字符串时返回相对前缀 /api', () => {
    expect(resolveApiEndpoint()).toEqual({ url: '/api' });
    expect(resolveApiEndpoint('   ')).toEqual({ url: '/api' });
  });

  it('跨源根域名拆分为 origin 与根路径 /', () => {
    expect(resolveApiEndpoint('https://api.moelian.test')).toEqual({
      origin: 'https://api.moelian.test',
      url: '/',
    });
  });

  it('跨源带路径前缀时保留 origin 并去除尾斜杠', () => {
    expect(resolveApiEndpoint('https://api.moelian.test/v2/api///')).toEqual({
      origin: 'https://api.moelian.test',
      url: '/v2/api',
    });
  });

  it('相对路径同样规范化首尾斜杠', () => {
    expect(resolveApiEndpoint('custom/api/')).toEqual({ url: '/custom/api' });
  });
});

describe('admin TSX rendering smoke', () => {
  it('渲染交互组件并响应用户点击', async () => {
    const user = userEvent.setup();
    render(<CounterProbe />);

    const button = screen.getByRole('button', { name: 'count: 0' });
    await user.click(button);

    expect(screen.getByRole('button', { name: 'count: 1' })).toBeTruthy();
  });
});

describe('createAppQueryClient', () => {
  it('使用统一的默认查询策略构造 QueryClient', () => {
    const client = createAppQueryClient();
    const defaults = client.getDefaultOptions().queries;
    expect(defaults?.retry).toBe(false);
    expect(defaults?.refetchOnWindowFocus).toBe(false);
    expect(defaults?.staleTime).toBe(30_000);
  });
});

describe('createAuthAwareFetch single-flight refresh', () => {
  it('单 Tab 三路并发 401 仅发起 1 次 /auth/refresh 并自动重放全部请求', async () => {
    let state = {
      accessToken: 'expired-token' as string | null,
      version: 1,
    };
    let refreshCount = 0;

    const mockFetch = vi.fn<typeof fetch>(async (input, init) => {
      const url = resolveRequestUrl(input);
      if (url === '/api/auth/refresh') {
        refreshCount += 1;
        await Promise.resolve();
        return new Response(
          JSON.stringify({
            accessToken: 'fresh-token-2',
            user: {
              id: 1,
              username: 'admin',
              nickname: '管理员',
              role: 'SuperAdmin',
              avatarUrl: '',
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }

      const headers = new Headers(init?.headers);
      if (headers.get('authorization') === 'Bearer fresh-token-2') {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ code: 'UNAUTHORIZED' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    });

    const wrappedFetch = createAuthAwareFetch({
      endpoint: { url: '/api' },
      baseFetch: mockFetch,
      getAuthState: () => state,
      onRefreshed: (accessToken) => {
        state = { accessToken, version: state.version + 1 };
      },
      onRefreshFailed: () => {
        state = { accessToken: null, version: state.version + 1 };
      },
      broadcastFlushMs: 0,
      hasBroadcastChannel: () => false,
    });

    const responses = await Promise.all([
      wrappedFetch('/api/auth/me', { method: 'GET' }, {}, ['auth', 'me']),
      wrappedFetch('/api/auth/me', { method: 'GET' }, {}, ['auth', 'me']),
      wrappedFetch('/api/auth/me', { method: 'GET' }, {}, ['auth', 'me']),
    ]);

    expect(refreshCount).toBe(1);
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200]);
    expect(state.accessToken).toBe('fresh-token-2');
  });

  it('auth.login 返回 401 时不触发刷新请求', async () => {
    let refreshCount = 0;
    const mockFetch = vi.fn<typeof fetch>(async (input) => {
      const url = resolveRequestUrl(input);
      if (url === '/api/auth/refresh') {
        refreshCount += 1;
      }
      return new Response(JSON.stringify({ code: 'INVALID_CREDENTIALS' }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      });
    });

    const options: AuthAwareFetchOptions = {
      endpoint: { url: '/api' },
      baseFetch: mockFetch,
      getAuthState: () => ({ accessToken: null, version: 0 }),
      onRefreshed: () => undefined,
      onRefreshFailed: () => undefined,
      broadcastFlushMs: 0,
      hasBroadcastChannel: () => false,
    };
    const wrappedFetch = createAuthAwareFetch(options);

    const response = await wrappedFetch('/api/auth/login', { method: 'POST' }, {}, [
      'auth',
      'login',
    ]);

    expect(response.status).toBe(401);
    expect(refreshCount).toBe(0);
  });

  it('暴露供 Slice 4 消费的 orpcClient 与 TanStack Query 工具契约', () => {
    expect(typeof orpcClient.auth.login).toBe('function');
    expect(typeof orpcClient.auth.me).toBe('function');

    const meQuery = orpc.auth.me.queryOptions();
    expect(Array.isArray(meQuery.queryKey)).toBe(true);
    expect(typeof meQuery.queryFn).toBe('function');
  });
});
