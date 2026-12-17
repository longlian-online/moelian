import { ORPCError, ResponseError } from '@orpc/client';
import { describe, expect, it, vi } from 'vitest';
import { nextTick, reactive } from 'vue';

import { createUserApiClient } from '~/composables/useUserApi';
import { getAccountAvatarInitial } from '~/lib/account/avatar';
import { useRegistrationChecks } from '~/lib/account/useRegistrationChecks';
import { resolveOrpcErrorMessage } from '~/utils/orpcError';

describe('orpcError & account avatar helpers', () => {
  it('直接复用契约 SSOT 错误文案与 Retry-After 格式化，不再维护平行文案表', async () => {
    const rateLimitError = new ORPCError('TOO_MANY_REQUESTS', {
      message: '请求过于频繁，请稍后再试',
      data: { retryAfterSeconds: 45 },
    });
    expect(resolveOrpcErrorMessage(rateLimitError)).toBe('操作过于频繁，请 45 秒后重试');

    const minuteRateLimitError = new ORPCError('TOO_MANY_REQUESTS', {
      message: '请求过于频繁，请稍后再试',
      data: { retryAfterSeconds: 120 },
    });
    expect(resolveOrpcErrorMessage(minuteRateLimitError)).toBe('操作过于频繁，请约 2 分钟后重试');

    const headerOnly429 = new ResponseError({
      response: { status: 429, headers: { 'retry-after': '12' }, body: undefined },
    });
    expect(resolveOrpcErrorMessage(headerOnly429)).toBe('操作过于频繁，请 12 秒后重试');

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          defined: true,
          code: 'USER_ACCOUNT_CONFLICT',
          message: '邮箱已注册',
          data: { email: true },
        }),
        {
          status: 409,
          headers: { 'content-type': 'application/json' },
        },
      ),
    );
    const client = createUserApiClient('https://api.moelian.orb.local', mockFetch);
    let caughtConflict: unknown;
    try {
      await client.auth.sendCode({ body: { email: 'dup@example.com', purpose: 'register' } });
    } catch (error) {
      caughtConflict = error;
    }
    expect(resolveOrpcErrorMessage(caughtConflict)).toBe('邮箱已注册');

    const undefinedCodeError = new ORPCError('USER_CODE_INVALID', {
      message: 'raw server leak',
    });
    expect(resolveOrpcErrorMessage(undefinedCodeError)).toBe('验证码无效或已过期');

    const dailyLimitError = new ORPCError('USER_MAIL_DAILY_LIMIT', {
      message: '今日邮件已达到限额，请明天再试吧～',
    });
    expect(resolveOrpcErrorMessage(dailyLimitError)).toBe('今日邮件已达到限额，请明天再试吧～');

    expect(resolveOrpcErrorMessage(new Error('network down'), '默认提示')).toBe('默认提示');
  });

  it('按 nickname 提取 Unicode 首字符作为头像缩写并回退问号', () => {
    expect(getAccountAvatarInitial({ nickname: '花间墨莲' })).toBe('花');
    expect(getAccountAvatarInitial({ nickname: '  alice ' })).toBe('A');
    expect(getAccountAvatarInitial({ nickname: '   ' })).toBe('?');
    expect(getAccountAvatarInitial({ nickname: '🌸百合' })).toBe('🌸');
  });

  it('useRegistrationChecks 仅按邮箱防抖查重并正确消费邮箱冲突错误', async () => {
    vi.useFakeTimers();
    try {
      const checkRegistration = vi
        .fn<
          (
            body: { email: string },
            options?: { signal?: AbortSignal },
          ) => Promise<{
            email: boolean;
          }>
        >()
        .mockResolvedValue({
          email: true,
        });
      const fields = reactive({ email: '' });
      const { conflicts, applyConflict } = useRegistrationChecks(fields, checkRegistration);

      fields.email = 'Reader@Example.com';
      await nextTick();
      await vi.advanceTimersByTimeAsync(500);

      expect(checkRegistration).toHaveBeenCalledTimes(1);
      const [body, options] = checkRegistration.mock.calls[0] ?? [];
      expect(body).toEqual({ email: 'reader@example.com' });
      expect(options?.signal).toBeInstanceOf(AbortSignal);
      expect(conflicts.email).toBe(true);

      conflicts.email = false;
      const conflictError = new ORPCError('USER_ACCOUNT_CONFLICT', {
        message: '邮箱已注册',
        data: { email: true },
      });
      expect(applyConflict(conflictError)).toBe(true);
      expect(conflicts.email).toBe(true);
      expect(applyConflict(new Error('other'))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('createUserApiClient 以 credentials: include 调用头像上传、更新与删除接口', async () => {
    const avatarUrl = 'https://cdn.example.com/Avatar/a.webp';
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ id: 8, url: avatarUrl }))
      .mockResolvedValueOnce(Response.json({ avatarUrl }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const client = createUserApiClient('https://api.example.com', fetcher);

    await expect(client.createAvatarUpload({ body: { size: 256 } })).resolves.toEqual({
      id: 8,
      url: avatarUrl,
    });
    await expect(client.updateAvatar({ body: { resourceId: 8 } })).resolves.toEqual({ avatarUrl });
    await expect(client.removeAvatar()).resolves.toBeUndefined();

    for (const action of ['upload', 'update', 'remove']) {
      expect(fetcher).toHaveBeenCalledWith(
        `https://api.example.com/user/avatar/${action}`,
        expect.objectContaining({ credentials: 'include', method: 'POST' }),
      );
    }
  });
});
