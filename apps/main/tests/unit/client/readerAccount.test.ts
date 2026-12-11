import { describe, expect, it, vi } from 'vitest';
import { effectScope, nextTick, reactive } from 'vue';

import { createReaderApiClient } from '~/composables/usePublicApi';
import { useReaderRegistrationChecks } from '~/composables/useReaderRegistrationChecks';
import { readerReturnPath } from '~/utils/readerAccount';

it('读者会话检查发送 Cookie 且不读写浏览器缓存', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValue(Response.json({ id: 1, username: 'reader' }));
  const client = createReaderApiClient('https://api.example.com', fetcher);

  await expect(client.me()).resolves.toEqual({ id: 1, username: 'reader' });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    'https://api.example.com/reader/me',
    expect.objectContaining({ credentials: 'include', cache: 'no-store' }),
  );
});

it('分别显示占用状态，输入改掉后忽略迟到的检查结果', async () => {
  type CheckRegistration = Parameters<typeof useReaderRegistrationChecks>[1];
  const firstEmail = Promise.withResolvers<Awaited<ReturnType<CheckRegistration>>>();
  const check = vi.fn<CheckRegistration>(({ body }) => {
    if (body.email === 'old@example.com') return firstEmail.promise;
    return Promise.resolve({
      email: body.email === 'reader@example.com',
      username: body.username === 'reader',
    });
  });
  const scope = effectScope();
  const fields = reactive({ email: '', username: '' });
  vi.useFakeTimers();
  try {
    const state = scope.run(() => useReaderRegistrationChecks(fields, check));
    fields.email = 'old@example.com';
    fields.username = ' Reader ';
    await nextTick();
    await vi.advanceTimersByTimeAsync(500);
    expect(state?.conflicts).toEqual({ email: false, username: true });

    fields.email = ' Reader@Example.Com ';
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
    expect(readerReturnPath('/manga/42?from=search#chapters')).toBe(
      '/manga/42?from=search#chapters',
    );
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
    expect(readerReturnPath(value)).toBe('/manga');
  });
});
