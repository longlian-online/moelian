import { randomUUID } from 'node:crypto';

import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import { MAIL_MAX_IN_FLIGHT } from '#infra/mail/mail.service.ts';
import type { MailMessage } from '#infra/mail/mail.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { VerificationStoreService } from '#modules/verification/verification-store.service.ts';
import {
  VERIFICATION_CODE_TTL_SECONDS,
  VERIFICATION_EMAIL_DAILY_LIMIT,
  VERIFICATION_GLOBAL_DAILY_LIMIT,
  VERIFICATION_GLOBAL_HOURLY_LIMIT,
  VERIFICATION_MAX_ATTEMPTS,
  VERIFICATION_RESEND_COOLDOWN_SECONDS,
  VERIFICATION_RESERVATION_MS,
} from '#modules/verification/verification.constants.ts';
import { VerificationService } from '#modules/verification/verification.service.ts';

const input = { email: 'Reader@Example.com', purpose: 'register', shouldDeliver: true } as const;
const reset = { ...input, purpose: 'reset_password' } as const;
const ghost = { ...reset, email: 'ghost@example.com', shouldDeliver: false };
const cooldownMs = VERIFICATION_RESEND_COOLDOWN_SECONDS * 1000;
const accepted = { resendAfterSeconds: VERIFICATION_RESEND_COOLDOWN_SECONDS };
const invalid = { code: 'USER_CODE_INVALID', status: 400 };
const throttled = { code: 'TOO_MANY_REQUESTS', status: 429 };

const CODE_PATTERN = /\d{6}/;

const setup = () => {
  const config = {
    auth: { jwtSecret: randomUUID() },
    redis: { keyPrefix: 'test' },
  } as unknown as AppConfigService;
  const logger = {
    info: vi.fn<() => void>(),
    warn: vi.fn<() => void>(),
    error: vi.fn<(message: string, meta: { event: string }) => void>(),
  };
  const mail = {
    assertAvailable: vi.fn<() => void>(),
    send: vi.fn<(msg: MailMessage) => Promise<void>>().mockResolvedValue(undefined),
  };
  const store = new VerificationStoreService(config, null);
  const service = new VerificationService(
    store,
    mail,
    config,
    logger as unknown as AppLoggerService,
  );
  const lastMail = () => {
    const message = mail.send.mock.calls.at(-1)?.[0];
    const code = message?.text.match(CODE_PATTERN)?.[0];
    if (!message || !code) throw new Error('未捕获验证码邮件');
    return { message, code };
  };
  return { service, mail, logger, lastMail, store };
};

const reserve = async (store: VerificationStoreService, email: string, now: number) => {
  const result = await store.acquireSendSlot('register', email, true, now);
  if (!result.allowed) throw new Error(result.reason);
  return result.slot;
};

afterEach(() => {
  vi.useRealTimers();
});

describe('VerificationService', () => {
  it('SMTP 仍未响应时已返回倒计时，成功后才可核销一次', async () => {
    const { service, mail, lastMail } = setup();
    const pending = Promise.withResolvers<void>();
    mail.send.mockReturnValueOnce(pending.promise);
    expect(await service.sendCode(input)).toEqual(accepted);
    const { message, code } = lastMail();
    expect(message.to).toBe('reader@example.com');
    expect(message.subject).toBe('【moelian】注册验证码');
    expect(message.text).toContain('【moelian】注册验证码');
    expect(message.html).toContain('cid:moelian-logo');
    expect(message.html).not.toContain('>moelian<');
    expect(message.html).not.toContain('myqcloud.com');
    expect(message.attachments?.map((item) => item.cid)).toEqual(['moelian-logo']);
    await expect(service.peekVerify(input.email, code, 'register')).rejects.toMatchObject(invalid);
    await expect(service.sendCode({ ...input, email: message.to })).rejects.toMatchObject(
      throttled,
    );
    pending.resolve();
    await service.onModuleDestroy();
    await service.peekVerify(input.email, code, 'register');
    await service.verifyAndConsume(input.email, code, 'register');
    await expect(service.verifyAndConsume(input.email, code, 'register')).rejects.toMatchObject(
      invalid,
    );
  });

  it('超时不激活验证码，退回冷却和配额，重试后可以核销', async () => {
    const { service, mail, lastMail, logger } = setup();
    for (let i = 0; i < VERIFICATION_EMAIL_DAILY_LIMIT; i += 1) {
      mail.send.mockRejectedValueOnce(new Error('SMTP 邮件发送失败（ETIMEDOUT）'));
      expect(await service.sendCode(input)).toEqual(accepted);
      await expect(
        service.peekVerify(input.email, lastMail().code, 'register'),
      ).rejects.toMatchObject(invalid);
    }
    expect(logger.error).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ event: 'verification.mail.failed', stage: 'send' }),
    );
    expect(await service.sendCode(input)).toEqual(accepted);
    await service.onModuleDestroy();
    await service.verifyAndConsume(input.email, lastMail().code, 'register');
  });

  it('重发失败保留之前仍有效的验证码', async () => {
    vi.useFakeTimers();
    const { service, mail, lastMail } = setup();
    await service.sendCode(reset);
    const { code } = lastMail();
    vi.advanceTimersByTime(cooldownMs);
    mail.send.mockRejectedValueOnce(new Error('SMTP 邮件发送失败'));
    await service.sendCode(reset);
    await service.onModuleDestroy();
    await expect(
      service.verifyAndConsume(reset.email, code, reset.purpose),
    ).resolves.toBeUndefined();
  });

  it('改密或注销时撤销在途重置验证码', async () => {
    const { service, mail, lastMail } = setup();
    const pending = Promise.withResolvers<void>();
    mail.send.mockReturnValueOnce(pending.promise);
    await service.sendCode(reset);
    await service.invalidateReset(reset.email);
    pending.resolve();
    await service.onModuleDestroy();
    await expect(
      service.verifyAndConsume(reset.email, lastMail().code, reset.purpose),
    ).rejects.toMatchObject(invalid);
  });

  it('静默找回保留冷却，邮件禁用和容量耗尽均不透露账号状态', async () => {
    const { service, mail } = setup();
    expect(await service.sendCode(ghost)).toEqual(accepted);
    await expect(service.sendCode(ghost)).rejects.toMatchObject(throttled);
    expect(mail.send).not.toHaveBeenCalled();
    mail.assertAvailable.mockImplementation(() => {
      throw new Error('邮件服务尚未配置');
    });
    for (const request of [ghost, reset])
      await expect(service.sendCode(request)).rejects.toThrow('邮件服务尚未配置');
    mail.assertAvailable.mockReset();
    const pending = Promise.withResolvers<void>();
    mail.send.mockReturnValue(pending.promise);
    const results = await Promise.allSettled(
      Array.from({ length: MAIL_MAX_IN_FLIGHT + 1 }, (_, i) =>
        service.sendCode({ ...input, email: `u${i}@example.com` }),
      ),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(
      MAIL_MAX_IN_FLIGHT,
    );
    expect(mail.send).toHaveBeenCalledTimes(MAIL_MAX_IN_FLIGHT);
    for (const request of [ghost, reset])
      await expect(service.sendCode(request)).rejects.toThrow('暂时不可用');
    pending.resolve();
    await vi.waitFor(async () =>
      expect(
        await service.sendCode({ ...input, email: `u${MAIL_MAX_IN_FLIGHT}@example.com` }),
      ).toEqual(accepted),
    );
    await service.onModuleDestroy();
  });

  it('停机拒绝新请求并等待已受理的任务完成', async () => {
    const { service, mail, lastMail } = setup();
    const pending = Promise.withResolvers<void>();
    mail.send.mockReturnValueOnce(pending.promise);
    await service.sendCode(input);
    const stopped = vi.fn<() => void>();
    const drain = service.onModuleDestroy().then(stopped);
    await expect(service.sendCode(reset)).rejects.toThrow('暂时不可用');
    expect(stopped).not.toHaveBeenCalled();
    pending.resolve();
    await drain;
    await service.verifyAndConsume(input.email, lastMail().code, input.purpose);
  });

  it('激活和回滚都异常时仍记录失败，且日志不带 Redis 命令参数', async () => {
    const { service, store, logger } = setup();
    vi.spyOn(store, 'confirmSendSlot').mockRejectedValueOnce(new Error(input.email));
    vi.spyOn(store, 'releaseSendSlot').mockRejectedValueOnce(new Error(input.email));
    await service.sendCode(input);
    await service.onModuleDestroy();
    expect(logger.error.mock.calls.map(([, meta]) => meta.event)).toEqual([
      'verification.mail.failed',
      'verification.mail.release_failed',
    ]);
    expect(JSON.stringify(logger.error.mock.calls)).not.toContain(input.email);
  });
});

describe('VerificationStoreService', () => {
  it('激活后计时，5 次错码作废，成功消费时撤销同用途在途请求', async () => {
    const { store } = setup();
    const { email, purpose } = input;
    const start = Date.now();
    const ttl = VERIFICATION_CODE_TTL_SECONDS * 1000;
    const first = await reserve(store, email, start);
    expect(await store.confirmSendSlot(first, 'first', start + 1000)).toBe(true);
    expect(await store.peekVerifyCode(purpose, email, 'first', start + ttl)).toBe(true);
    expect(await store.peekVerifyCode(purpose, email, 'first', start + ttl + 1000)).toBe(false);
    const second = await reserve(store, email, start + 2 * ttl);
    await store.confirmSendSlot(second, 'second', second.startedAtMs);
    for (let i = 0; i < VERIFICATION_MAX_ATTEMPTS; i += 1) {
      expect(await store.peekVerifyCode(purpose, email, 'wrong', second.startedAtMs)).toBe(false);
    }
    expect(await store.verifyAndConsumeCode(purpose, email, 'second', second.startedAtMs)).toBe(
      false,
    );
    const third = await reserve(store, email, start + 3 * ttl);
    await store.confirmSendSlot(third, 'third', third.startedAtMs);
    const fourth = await reserve(store, email, third.startedAtMs + cooldownMs);
    expect(await store.verifyAndConsumeCode(purpose, email, 'third', fourth.startedAtMs)).toBe(
      true,
    );
    expect(await store.confirmSendSlot(fourth, 'fourth', fourth.startedAtMs)).toBe(false);
  });

  it('过期、重复回滚与迟到确认不影响新冷却和单邮箱额度', async () => {
    const { store } = setup();
    const { purpose, email } = input;
    const start = Date.now();
    const old = await reserve(store, email, start);
    expect(await store.confirmSendSlot(old, 'expired', start + VERIFICATION_RESERVATION_MS)).toBe(
      false,
    );
    for (let i = 1; i <= VERIFICATION_EMAIL_DAILY_LIMIT; i += 1) {
      const now = start + i * cooldownMs;
      const slot = await reserve(store, email, now);
      await store.releaseSendSlot(old);
      expect(await store.confirmSendSlot(slot, 'new', now)).toBe(true);
      await store.releaseSendSlot(slot);
      expect(await store.confirmSendSlot(old, 'old', now)).toBe(false);
      expect(await store.acquireSendSlot(purpose, email, true, now)).toMatchObject({
        allowed: false,
        reason: 'cooldown',
      });
      expect(await store.peekVerifyCode(purpose, email, 'new', now)).toBe(true);
    }
    expect(
      await store.acquireSendSlot(
        purpose,
        email,
        true,
        start + (VERIFICATION_EMAIL_DAILY_LIMIT + 1) * cooldownMs,
      ),
    ).toMatchObject({ allowed: false, reason: 'quota' });
  });

  it('全站小时和自然日限额覆盖静默找回，午夜切换按申请日期结算', async () => {
    const { store } = setup();
    const midnight = Date.parse('2026-12-17T00:00:00+08:00');
    const first = midnight - 2 * 60 * 60_000;
    for (let i = 0; i < VERIFICATION_GLOBAL_HOURLY_LIMIT; i += 1) {
      const slot = await reserve(store, `u${i}@example.com`, first);
      expect(await store.confirmSendSlot(slot, 'value', first)).toBe(true);
    }
    expect(await store.acquireSendSlot(ghost.purpose, ghost.email, false, first)).toMatchObject({
      allowed: false,
      reason: 'quota',
    });
    for (let i = VERIFICATION_GLOBAL_HOURLY_LIMIT; i < VERIFICATION_GLOBAL_DAILY_LIMIT; i += 1) {
      const slot = await reserve(store, `u${i}@example.com`, midnight - 1000);
      expect(await store.confirmSendSlot(slot, 'value', midnight)).toBe(true);
    }
    for (const request of [input, ghost]) {
      expect(
        await store.acquireSendSlot(
          request.purpose,
          request.email,
          request.shouldDeliver,
          midnight - 1,
        ),
      ).toMatchObject({ allowed: false, reason: 'daily_limit' });
      expect(
        await store.acquireSendSlot(
          request.purpose,
          request.email,
          request.shouldDeliver,
          midnight + 60 * 60_000,
        ),
      ).toMatchObject({ allowed: true });
    }
  });
});
