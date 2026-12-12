import { describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, reactive } from 'vue';

import { createUserApiClient } from '~/composables/usePublicApi';
import { useUserRegistrationChecks } from '~/composables/useUserRegistrationChecks';
import { userReturnPath } from '~/utils/userAccount';

it('用户会话检查携带 Cookie 且不读写浏览器缓存', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ expiresIn: 900, user: { id: 1, username: 'user_one' } }));
  const client = createUserApiClient('https://api.example.com', fetcher);

  await expect(client.me()).resolves.toEqual({
    expiresIn: 900,
    user: { id: 1, username: 'user_one' },
  });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    'https://api.example.com/user/me',
    expect.objectContaining({ credentials: 'include', cache: 'no-store' }),
  );
});

it('分别显示占用状态，输入改掉后忽略迟到的检查结果', async () => {
  type CheckRegistration = Parameters<typeof useUserRegistrationChecks>[1];
  const firstEmail = Promise.withResolvers<Awaited<ReturnType<CheckRegistration>>>();
  const check = vi.fn<CheckRegistration>(({ body }) => {
    if (body.email === 'old@example.com') return firstEmail.promise;
    return Promise.resolve({
      email: body.email === 'user@example.com',
      username: body.username === 'user_one',
    });
  });
  const scope = effectScope();
  const fields = reactive({ email: '', username: '' });
  vi.useFakeTimers();
  try {
    const state = scope.run(() => useUserRegistrationChecks(fields, check));
    fields.email = 'old@example.com';
    fields.username = ' User_One ';
    await nextTick();
    await vi.advanceTimersByTimeAsync(500);
    expect(state?.conflicts).toEqual({ email: false, username: true });

    fields.email = ' User@Example.Com ';
    await nextTick();
    await vi.advanceTimersByTimeAsync(500);
    expect(state?.conflicts).toEqual({ email: true, username: true });

    fields.email = '';
    await nextTick();
    firstEmail.resolve({ email: true, username: false });
    await firstEmail.promise;
    expect(state?.conflicts).toEqual({ email: false, username: true });
  } finally {
    scope.stop();
    vi.useRealTimers();
  }
});

describe('登录后返回地址', () => {
  it('保留站内页面、搜索参数和锚点', () => {
    expect(userReturnPath('/manga/42?from=search#chapters')).toBe('/manga/42?from=search#chapters');
  });

  it.each([
    undefined,
    null,
    ['/', '//example.com'],
    'https://example.com',
    '//example.com',
    '///example.com',
    '/a/..//example.com',
    '/\\example.com',
    '/account?mode=register',
    '/\nexample.com',
  ])('拒绝外部跳转或账号页循环：%s', (value) => {
    expect(userReturnPath(value)).toBe('/manga');
  });
});
