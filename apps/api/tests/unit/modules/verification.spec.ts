import type { Redis } from 'ioredis';
import { describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { MailMessage } from '#infra/mail/mail.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { VerificationStoreService } from '#modules/verification/verification-store.service.ts';
import {
  VERIFICATION_EMAIL_DAILY_LIMIT,
  VERIFICATION_GLOBAL_DAILY_LIMIT,
  VERIFICATION_MAX_ATTEMPTS,
  VERIFICATION_RESEND_COOLDOWN_SECONDS,
} from '#modules/verification/verification.constants.ts';
import { VerificationService } from '#modules/verification/verification.service.ts';

const CODE_PATTERN = /(\d{6})/;

const createConfig = (): AppConfigService =>
  ({
    auth: { jwtSecret: 'verification-unit-test-secret-32-chars-minimum' },
    redis: { url: undefined, keyPrefix: 'test' },
  }) as unknown as AppConfigService;

const createLogger = (): AppLoggerService =>
  ({
    info: vi.fn<() => void>(),
    warn: vi.fn<() => void>(),
    error: vi.fn<() => void>(),
    debug: vi.fn<() => void>(),
  }) as unknown as AppLoggerService;

const extractSentCode = (msg: MailMessage | undefined): string => {
  const match = msg ? CODE_PATTERN.exec(msg.text) : null;
  if (!match?.[1]) {
    throw new Error('未在邮件正文中找到 6 位验证码');
  }
  return match[1];
};

describe('VerificationService', () => {
  it('同步发送验证码并完成冷却锁、核销防重放与 5 次错码作废', async () => {
    const sendMail = vi.fn<(msg: MailMessage) => Promise<void>>().mockResolvedValue(undefined);
    const store = new VerificationStoreService(createConfig(), null);
    const service = new VerificationService(
      store,
      { send: sendMail },
      createConfig(),
      createLogger(),
    );

    const res = await service.sendCode({
      email: 'Reader@Example.com',
      purpose: 'register',
      shouldDeliver: true,
    });
    expect(res).toEqual({ resendAfterSeconds: VERIFICATION_RESEND_COOLDOWN_SECONDS });
    expect(sendMail).toHaveBeenCalledTimes(1);
    const sentMail = sendMail.mock.calls[0]?.[0];
    expect(sentMail?.to).toBe('reader@example.com');
    expect(sentMail?.subject).toBe('【moelian】注册验证码');
    expect(sentMail?.text).toContain('【moelian】注册验证码');
    expect(sentMail?.html).toContain('cid:moelian-logo');
    expect(sentMail?.html).toContain('cid:moelian-mail-bg');
    expect(sentMail?.html).not.toContain('>moelian<');
    expect(sentMail?.html).not.toContain('myqcloud.com');
    expect(sentMail?.attachments?.map((item) => item.cid)).toEqual([
      'moelian-logo',
      'moelian-mail-bg',
    ]);

    // 60 秒冷却期内拒绝重复发码
    await expect(
      service.sendCode({
        email: 'reader@example.com',
        purpose: 'register',
        shouldDeliver: true,
      }),
    ).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS', status: 429 });

    const code = extractSentCode(sentMail);
    await expect(
      service.peekVerify('reader@example.com', code, 'register'),
    ).resolves.toBeUndefined();
    await expect(
      service.verifyAndConsume('reader@example.com', code, 'register'),
    ).resolves.toBeUndefined();
    // 消费后不可重放
    await expect(
      service.verifyAndConsume('reader@example.com', code, 'register'),
    ).rejects.toMatchObject({ code: 'USER_CODE_INVALID', status: 400 });

    // 验证 5 次错误尝试后自动作废
    await store.saveCode('reset_password', 'victim@example.com', 'non-matching-hash', 600);
    for (let i = 0; i < VERIFICATION_MAX_ATTEMPTS; i += 1) {
      await expect(
        service.peekVerify('victim@example.com', '000000', 'reset_password'),
      ).rejects.toMatchObject({ code: 'USER_CODE_INVALID', status: 400 });
    }
    expect(
      await store.verifyAndConsumeCode('reset_password', 'victim@example.com', 'non-matching-hash'),
    ).toBe(false);
  });

  it('发信失败自动释放冷却与配额；shouldDeliver=false 不发信不占配额；单邮箱 24h 达上限拦截', async () => {
    const sendMail = vi.fn<(msg: MailMessage) => Promise<void>>();
    const store = new VerificationStoreService(createConfig(), null);
    const service = new VerificationService(
      store,
      { send: sendMail },
      createConfig(),
      createLogger(),
    );

    // 不存在的邮箱走找回密码静默返回且不触发 MailService
    await expect(
      service.sendCode({
        email: 'ghost@example.com',
        purpose: 'reset_password',
        shouldDeliver: false,
      }),
    ).resolves.toEqual({ resendAfterSeconds: VERIFICATION_RESEND_COOLDOWN_SECONDS });
    expect(sendMail).not.toHaveBeenCalled();

    // SMTP 失败释放冷却锁，随后可立即重试成功
    sendMail.mockRejectedValueOnce(new Error('SMTP 邮件发送失败（ETIMEDOUT）'));
    await expect(
      service.sendCode({
        email: 'retry@example.com',
        purpose: 'register',
        shouldDeliver: true,
      }),
    ).rejects.toThrow('ETIMEDOUT');

    sendMail.mockResolvedValueOnce(undefined);
    await expect(
      service.sendCode({
        email: 'retry@example.com',
        purpose: 'register',
        shouldDeliver: true,
      }),
    ).resolves.toEqual({ resendAfterSeconds: VERIFICATION_RESEND_COOLDOWN_SECONDS });

    // 验证单邮箱 24h 上限（跳过冷却推进时间）
    const baseNow = Date.now() + 10_000;
    for (let i = 0; i < VERIFICATION_EMAIL_DAILY_LIMIT; i += 1) {
      const slot = await store.acquireSendSlot(
        'register',
        'quota@example.com',
        true,
        baseNow + i * 65_000,
      );
      expect(slot).toEqual({ allowed: true });
    }
    const blocked = await store.acquireSendSlot(
      'register',
      'quota@example.com',
      true,
      baseNow + VERIFICATION_EMAIL_DAILY_LIMIT * 65_000,
    );
    expect(blocked).toMatchObject({ allowed: false, reason: 'quota' });
  });

  it('全站日限额按北京时间自然日 00:00 自动清零，且满载时对未注册找回密码同步拦截防枚举', async () => {
    const store = new VerificationStoreService(createConfig(), null);
    const beforeMidnight = new Date('2026-12-16T23:59:50+08:00').getTime();

    // 通过两个早先小时窗口凑满当日 400 封（避开单小时 200 上限干扰跨午夜验证）
    const windowA = new Date('2026-12-16T20:00:00+08:00').getTime();
    const windowB = new Date('2026-12-16T22:00:00+08:00').getTime();
    for (let i = 0; i < 200; i += 1) {
      expect(await store.acquireSendSlot('register', `u${i}@example.com`, true, windowA)).toEqual({
        allowed: true,
      });
    }
    for (let i = 200; i < VERIFICATION_GLOBAL_DAILY_LIMIT; i += 1) {
      expect(await store.acquireSendSlot('register', `u${i}@example.com`, true, windowB)).toEqual({
        allowed: true,
      });
    }

    // 23:59:50 当日满 400 后：已注册与未注册（consumeMailQuota=false）均被 daily_limit 拦截
    expect(
      await store.acquireSendSlot('register', 'extra@example.com', true, beforeMidnight),
    ).toMatchObject({ allowed: false, reason: 'daily_limit' });
    expect(
      await store.acquireSendSlot('reset_password', 'ghost@example.com', false, beforeMidnight),
    ).toMatchObject({ allowed: false, reason: 'daily_limit' });

    // 跨过北京时间 00:00（仅 15 秒后）立即切入次日自然日桶并恢复可用
    const afterMidnight = new Date('2026-12-17T00:00:05+08:00').getTime();
    expect(
      await store.acquireSendSlot('register', 'extra@example.com', true, afterMidnight),
    ).toEqual({ allowed: true });
  });

  it('注入 Redis 客户端时走原子 Lua 脚本与 SET NX EX 冷却锁，全站日上限 400 按自然日分桶拦截且防枚举', async () => {
    expect(VERIFICATION_GLOBAL_DAILY_LIMIT).toBe(400);

    const set = vi.fn<() => Promise<string | null>>().mockResolvedValue('OK');
    const get = vi.fn<() => Promise<string | null>>().mockResolvedValue(null);
    const evalMock = vi
      .fn<(...args: Array<unknown>) => Promise<unknown>>()
      .mockResolvedValueOnce([1, 90_000])
      .mockResolvedValueOnce([1, 86_400])
      .mockResolvedValueOnce([1, 3_600])
      .mockResolvedValueOnce(1);
    const hset = vi.fn<() => Promise<number>>().mockResolvedValue(2);
    const expire = vi.fn<() => Promise<number>>().mockResolvedValue(1);
    const del = vi.fn<() => Promise<number>>().mockResolvedValue(1);

    const fakeRedis = { set, get, eval: evalMock, hset, expire, del } as unknown as Redis;
    const store = new VerificationStoreService(createConfig(), fakeRedis);
    const fixedNow = new Date('2026-12-16T22:00:00+08:00').getTime();

    expect(await store.acquireSendSlot('register', 'redis@example.com', true, fixedNow)).toEqual({
      allowed: true,
    });
    expect(evalMock.mock.calls[0]?.[2]).toBe('test:user:v:quota:global:2026-12-16');

    await store.saveCode('register', 'redis@example.com', 'hash-abc', 600);
    expect(await store.verifyAndConsumeCode('register', 'redis@example.com', 'hash-abc')).toBe(
      true,
    );
    await store.invalidateCode('reset_password', 'redis@example.com');

    expect(set).toHaveBeenCalledWith(
      'test:user:v:{register:redis@example.com}:cooldown',
      '1',
      'EX',
      VERIFICATION_RESEND_COOLDOWN_SECONDS,
      'NX',
    );
    expect(hset).toHaveBeenCalledWith(
      'test:user:v:{register:redis@example.com}:code',
      'hash',
      'hash-abc',
      'attempts',
      '0',
    );
    expect(del).toHaveBeenCalledWith('test:user:v:{reset_password:redis@example.com}:code');

    // 全站每日 400 封限额已满时：回滚冷却锁、返回 daily_limit、抛 USER_MAIL_DAILY_LIMIT 且不再调 mail.send
    evalMock.mockResolvedValueOnce([0, 43_200]);
    const sendMail = vi.fn<(msg: MailMessage) => Promise<void>>().mockResolvedValue(undefined);
    const limitedService = new VerificationService(
      store,
      { send: sendMail },
      createConfig(),
      createLogger(),
    );
    await expect(
      limitedService.sendCode({
        email: 'blocked@example.com',
        purpose: 'register',
        shouldDeliver: true,
      }),
    ).rejects.toMatchObject({
      code: 'USER_MAIL_DAILY_LIMIT',
      status: 429,
      message: '今日邮件已达到限额，请明天再试吧～',
    });
    expect(sendMail).not.toHaveBeenCalled();
    expect(del).toHaveBeenCalledWith('test:user:v:{register:blocked@example.com}:cooldown');

    // 未注册邮箱找回密码（shouldDeliver=false）在全站日限额满载时同样返回 USER_MAIL_DAILY_LIMIT，防枚举
    get.mockResolvedValueOnce(String(VERIFICATION_GLOBAL_DAILY_LIMIT));
    await expect(
      limitedService.sendCode({
        email: 'ghost@example.com',
        purpose: 'reset_password',
        shouldDeliver: false,
      }),
    ).rejects.toMatchObject({
      code: 'USER_MAIL_DAILY_LIMIT',
      status: 429,
      message: '今日邮件已达到限额，请明天再试吧～',
    });
    expect(sendMail).not.toHaveBeenCalled();
    expect(del).toHaveBeenCalledWith('test:user:v:{reset_password:ghost@example.com}:cooldown');
  });
});
