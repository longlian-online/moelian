import { ORPCError } from '@orpc/client';
import { describe, expect, it, vi } from 'vitest';

import { createUserApiClient } from '~/composables/useUserApi';
import { getAccountAvatarInitial, resolveUserErrorMessage } from '~/utils/userAccount';

describe('userAccount helpers', () => {
  it('直接复用契约 SSOT 错误文案与 Retry-After 格式化，不再维护平行文案表', async () => {
    const rateLimitError = new ORPCError('TOO_MANY_REQUESTS', {
      message: '请求过于频繁，请稍后再试',
      data: { retryAfterSeconds: 45 },
    });
    expect(resolveUserErrorMessage(rateLimitError)).toBe('提交过于频繁，请45 秒后重试。');

    const mockFetch = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          defined: true,
          code: 'USER_ACCOUNT_CONFLICT',
          message: '该邮箱已被注册',
          data: { username: false, email: true },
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
    expect(resolveUserErrorMessage(caughtConflict)).toBe('该邮箱已被注册');

    const undefinedCodeError = new ORPCError('USER_CODE_INVALID', {
      message: 'raw server leak',
    });
    expect(resolveUserErrorMessage(undefinedCodeError)).toBe('验证码无效或已过期');

    expect(resolveUserErrorMessage(new Error('network down'), '默认提示')).toBe('默认提示');
  });

  it('按 nickname 优先提取 Unicode 首字符作为头像缩写并回退 username', () => {
    expect(getAccountAvatarInitial({ nickname: '花间墨莲', username: 'reader_a' })).toBe('花');
    expect(getAccountAvatarInitial({ nickname: '  alice ', username: 'reader_a' })).toBe('A');
    expect(getAccountAvatarInitial({ nickname: '   ', username: 'reader_a' })).toBe('R');
    expect(getAccountAvatarInitial({ nickname: '🌸百合', username: 'reader_a' })).toBe('🌸');
  });
});
