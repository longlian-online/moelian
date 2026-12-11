import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_DEV_MAIN_SITE_URL,
  DEFAULT_PROD_MAIN_SITE_URL,
  resolveApiEndpoint,
  resolveMainSiteUrl,
} from '@/lib/env';
import { orpc, orpcClient } from '@/lib/orpc/client';
import { createAppQueryClient } from '@/lib/query-client';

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

describe('resolveMainSiteUrl', () => {
  it('缺省或非法协议时按开发/生产环境回退默认主站地址', () => {
    expect(resolveMainSiteUrl('', true)).toBe(DEFAULT_DEV_MAIN_SITE_URL);
    expect(resolveMainSiteUrl('', false)).toBe(DEFAULT_PROD_MAIN_SITE_URL);
    expect(resolveMainSiteUrl('javascript:alert(1)', false)).toBe(DEFAULT_PROD_MAIN_SITE_URL);
    expect(resolveMainSiteUrl('/relative-only', true)).toBe(DEFAULT_DEV_MAIN_SITE_URL);
    expect(resolveMainSiteUrl('http://', false)).toBe(DEFAULT_PROD_MAIN_SITE_URL);
  });

  it('保留合法 HTTP(S) 主站地址并去除末尾多余斜杠', () => {
    expect(resolveMainSiteUrl('https://moelian.example///', false)).toBe('https://moelian.example');
    expect(resolveMainSiteUrl('http://localhost:3100/reader/', true)).toBe(
      'http://localhost:3100/reader',
    );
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

describe('orpc contract client smoke', () => {
  it('暴露供业务切片消费的 orpcClient 与 TanStack Query 工具契约', () => {
    expect(typeof orpcClient.auth.login).toBe('function');
    expect(typeof orpcClient.auth.me).toBe('function');
    expect(typeof orpcClient.auth.updateProfile).toBe('function');
    expect(typeof orpcClient.auth.changePassword).toBe('function');

    const meQuery = orpc.auth.me.queryOptions();
    expect(Array.isArray(meQuery.queryKey)).toBe(true);
    expect(typeof meQuery.queryFn).toBe('function');
  });
});
