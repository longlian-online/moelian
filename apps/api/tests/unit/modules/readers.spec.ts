import { randomUUID } from 'node:crypto';

import { NodeAdapter } from '@nestjs/platform-node';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppConfigModule } from '#infra/config/app-config.module.ts';
import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DbModule } from '#infra/db/db.module.ts';
import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { ErrorsModule } from '#infra/errors/errors.module.ts';
import { MailService } from '#infra/mail/mail.service.ts';
import { ObservabilityModule } from '#infra/observability/observability.module.ts';
import { AppOrpcModule } from '#infra/orpc/orpc.module.ts';
import { RedisService } from '#infra/redis/redis.service.ts';
import { SecurityModule } from '#infra/security/security.module.ts';
import { StorageModule } from '#infra/storage/storage.module.ts';
import { AuthModule } from '#modules/auth/auth.module.ts';
import { ReaderCodeSendingService } from '#modules/readers/reader-code-sending.service.ts';
import { readerCodeRedisKeys } from '#modules/readers/reader-code.helper.ts';
import { ReaderLoginService } from '#modules/readers/reader-login.service.ts';
import { ReaderRegistrationService } from '#modules/readers/reader-registration.service.ts';
import { ReaderSessionLookupService } from '#modules/readers/reader-session-lookup.service.ts';
import { ReaderSessionsService } from '#modules/readers/reader-sessions.service.ts';
import { ReadersModule } from '#modules/readers/readers.module.ts';
import type { ReaderRegistrationCheckBody } from '@moelian/contracts/reader';
import { AccountStatus } from '@moelian/db';

import { configureApiApp } from '../../../src/app.module.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

const PASSWORD = 'ReaderPassword!2026';
const EMAIL = 'reader@example.com';
const ORIGIN = 'http://localhost:3000';
const CODE_PATTERN = /\d{6}/;
const CODE_DIGEST_PATTERN = /^[0-9a-f]{64}$/;
const REDIS_TEST_URL = process.env.API_TEST_REDIS_URL;
const send = vi.fn<MailService['send']>();

const lastCode = (): string => {
  const message = send.mock.calls.at(-1)?.[0];
  const code = message?.text.match(CODE_PATTERN)?.[0];
  if (!code) throw new Error('测试邮箱没有收到验证码');
  return code;
};

const createReaderTestApp = async (testDb: PgliteTestDb, redisUrl?: string) => {
  const moduleRef = await Test.createTestingModule({
    imports: [
      AppConfigModule.forRoot({
        env: {
          DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/moelian_api_test',
          JWT_SECRET: 'reader-test-secret-for-isolated-database-only',
          NODE_ENV: 'test',
          REDIS_URL: redisUrl,
        },
      }),
      ObservabilityModule,
      ErrorsModule,
      DbModule,
      AppOrpcModule,
      SecurityModule,
      StorageModule,
      AuthModule,
      ReadersModule,
    ],
  })
    .overrideProvider(DB_CLIENT)
    .useValue(testDb.db)
    .overrideProvider(MailService)
    .useValue({ send })
    .compile();
  const app = moduleRef.createNestApplication<NestNodeApplication>(
    new NodeAdapter({ trustProxy: 'loopback' }),
    { bodyParser: false },
  );
  configureApiApp(app, app.get(AppConfigService));
  await app.init();
  return app;
};

describe('读者账号与服务端会话', () => {
  let testDb: PgliteTestDb;
  let app: NestNodeApplication;
  let registration: ReaderRegistrationService;
  let authentication: ReaderLoginService;
  let verification: ReaderCodeSendingService;
  let lookup: ReaderSessionLookupService;
  let sessions: ReaderSessionsService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    app = await createReaderTestApp(testDb);
    registration = app.get(ReaderRegistrationService);
    authentication = app.get(ReaderLoginService);
    verification = app.get(ReaderCodeSendingService);
    lookup = app.get(ReaderSessionLookupService);
    sessions = app.get(ReaderSessionsService);
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
    send.mockReset().mockResolvedValue('file');
  });

  afterAll(async () => {
    await app.close();
    await testDb.close();
  });

  const register = async (email = EMAIL, username = 'reader_one') => {
    await verification.send(email);
    return registration.register({ email, username, password: PASSWORD, code: lastCode() });
  };

  const requestCode = (email: string) =>
    app.inject({
      method: 'POST',
      url: '/reader/auth/code',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      payload: JSON.stringify({ email }),
    });

  const checkRegistration = (body: ReaderRegistrationCheckBody) =>
    app.inject({
      method: 'POST',
      url: '/reader/auth/register/check',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      payload: JSON.stringify(body),
    });

  it('验证邮箱注册并自动建立会话，密码、验证码、会话凭证均不以明文入库', async () => {
    await verification.send(EMAIL);
    const code = lastCode();
    const challenge = await testDb.db.readerEmailVerification.findUniqueOrThrow({
      where: { email: EMAIL },
    });
    expect(challenge.code_hash).not.toContain(code);
    const issued = await registration.register({
      email: EMAIL,
      username: 'reader_one',
      password: PASSWORD,
      code,
    });
    const saved = await testDb.db.reader.findUniqueOrThrow({ where: { id: issued.reader.id } });
    expect(saved.password_hash).toContain('$argon2id$');
    expect(saved.password_hash).not.toContain(PASSWORD);
    const session = await testDb.db.readerSession.findFirstOrThrow();
    expect(session.token_hash).not.toBe(issued.token);
    expect(await lookup.me(issued.token)).toEqual(issued.reader);
    expect(await testDb.db.readerEmailVerification.count()).toBe(0);
    await expect(
      registration.register({ email: EMAIL, username: 'other', password: PASSWORD, code }),
    ).rejects.toMatchObject({ code: 'READER_CODE_INVALID' });
  });

  it('支持用户名和邮箱登录，错误密码及禁用账号无法登录', async () => {
    const first = await register();
    expect((await authentication.login({ identifier: EMAIL, password: PASSWORD })).reader).toEqual(
      first.reader,
    );
    expect(
      (await authentication.login({ identifier: 'reader_one', password: PASSWORD })).reader,
    ).toEqual(first.reader);
    await expect(
      authentication.login({ identifier: EMAIL, password: 'wrong-password-long' }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    await expect(
      authentication.login({ identifier: 'unknown', password: PASSWORD }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    await testDb.db.reader.update({
      where: { id: first.reader.id },
      data: { status: AccountStatus.Disabled },
    });
    await expect(
      authentication.login({ identifier: EMAIL, password: PASSWORD }),
    ).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    await expect(lookup.me(first.token)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('退出立即使当前会话失效，其他设备仍有效，重新登录替换当前凭证', async () => {
    const first = await register();
    const second = await authentication.login({ identifier: EMAIL, password: PASSWORD });
    await sessions.logout(first.token);
    await expect(lookup.me(first.token)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(await lookup.me(second.token)).toEqual(first.reader);
    const third = await authentication.login(
      { identifier: EMAIL, password: PASSWORD },
      second.token,
    );
    await expect(lookup.me(second.token)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(await lookup.me(third.token)).toEqual(first.reader);
    await sessions.logout(undefined);
    await sessions.logout(first.token);
  });

  it('拒绝过期或伪造会话', async () => {
    const issued = await register();
    await testDb.db.readerSession.updateMany({ data: { expires_at: new Date(0) } });
    await expect(lookup.me(issued.token)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(lookup.me('forged-token')).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('验证码尝试次数持久化，达到五次后正确验证码也不能使用', async () => {
    await verification.send(EMAIL);
    const code = lastCode();
    const wrongCode = code === '000000' ? '111111' : '000000';
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(
        registration.register({
          email: EMAIL,
          username: 'reader_one',
          password: PASSWORD,
          code: wrongCode,
        }),
      ).rejects.toMatchObject({ code: 'READER_CODE_INVALID' });
    }
    expect(
      (await testDb.db.readerEmailVerification.findUniqueOrThrow({ where: { email: EMAIL } }))
        .attempts,
    ).toBe(5);
    await expect(
      registration.register({ email: EMAIL, username: 'reader_one', password: PASSWORD, code }),
    ).rejects.toMatchObject({ code: 'READER_CODE_INVALID' });
    expect(await testDb.db.reader.count()).toBe(0);
  });

  it('过期验证码不能注册，失败不会留下半个账号', async () => {
    await verification.send(EMAIL);
    await testDb.db.readerEmailVerification.update({
      where: { email: EMAIL },
      data: { expires_at: new Date(0) },
    });
    await expect(
      registration.register({
        email: EMAIL,
        username: 'reader_one',
        password: PASSWORD,
        code: lastCode(),
      }),
    ).rejects.toMatchObject({ code: 'READER_CODE_INVALID' });
    expect(await testDb.db.reader.count()).toBe(0);
    expect(await testDb.db.readerSession.count()).toBe(0);
  });

  it('用户名和邮箱唯一，账号冲突时验证码消耗一起回滚', async () => {
    await register();
    await verification.send('another@example.com');
    const body = {
      email: 'another@example.com',
      username: 'reader_one',
      password: PASSWORD,
      code: lastCode(),
    };
    await expect(registration.register(body)).rejects.toMatchObject({
      code: 'READER_ACCOUNT_CONFLICT',
      data: { username: true, email: false },
    });
    expect((await registration.register({ ...body, username: 'reader_two' })).reader.username).toBe(
      'reader_two',
    );
    const pendingEmail = 'pending@example.com';
    await verification.send(pendingEmail);
    await testDb.db.reader.update({ where: { email: EMAIL }, data: { email: pendingEmail } });
    await expect(
      registration.register({
        ...body,
        email: pendingEmail,
        username: 'reader_three',
        code: lastCode(),
      }),
    ).rejects.toMatchObject({
      code: 'READER_ACCOUNT_CONFLICT',
      data: { username: false, email: true },
    });
  });

  it('分开检查邮箱与用户名，已注册邮箱不能再申请验证码', async () => {
    await register();
    send.mockClear();

    const email = await checkRegistration({ email: ' Reader@Example.Com ', username: 'unused' });
    expect(email.statusCode).toBe(200);
    expect(email.headers['cache-control']).toBe('private, no-store');
    expect(email.json()).toEqual({ email: true, username: false });

    const username = await checkRegistration({ username: ' READER_ONE ' });
    expect(username.statusCode).toBe(200);
    expect(username.json()).toEqual({ email: false, username: true });
    expect((await checkRegistration({})).statusCode).toBe(400);

    const rejected = await requestCode(EMAIL);
    expect(rejected.statusCode).toBe(409);
    expect(rejected.json()).toMatchObject({
      code: 'READER_ACCOUNT_CONFLICT',
      data: { username: false, email: true },
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('并发获取验证码仅发送一封，发送失败可以重试', async () => {
    const results = await Promise.allSettled([verification.send(EMAIL), verification.send(EMAIL)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(send).toHaveBeenCalledTimes(1);
    send.mockRejectedValueOnce(new Error('mail unavailable'));
    await expect(verification.send('failure@example.com')).rejects.toThrow('mail unavailable');
    expect(
      await testDb.db.readerEmailVerification.findUnique({
        where: { email: 'failure@example.com' },
      }),
    ).toBeNull();
    await expect(verification.send('failure@example.com')).resolves.toMatchObject({
      delivery: 'file',
      resendAfterSeconds: 60,
    });
  });

  it('验证码端点区分本地收件箱和 SMTP 接收，发送失败可立即重试', async () => {
    const local = await requestCode(EMAIL);
    expect(local.statusCode).toBe(200);
    expect(local.json()).toEqual({ delivery: 'file', resendAfterSeconds: 60 });

    const otherEmail = 'another@example.com';
    send.mockRejectedValueOnce(new Error('SMTP unavailable'));
    const failed = await requestCode(otherEmail);
    expect(failed.statusCode).toBe(500);
    expect(failed.json()).not.toHaveProperty('delivery');

    send.mockResolvedValueOnce('smtp');
    const accepted = await requestCode(otherEmail);
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toEqual({ delivery: 'smtp', resendAfterSeconds: 60 });
  });

  it('并发注册只消费一次验证码', async () => {
    await verification.send(EMAIL);
    const body = { email: EMAIL, username: 'reader_one', password: PASSWORD, code: lastCode() };
    const results = await Promise.allSettled([
      registration.register(body),
      registration.register(body),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await testDb.db.reader.count()).toBe(1);
    expect(await testDb.db.readerSession.count()).toBe(1);
  });

  it('HTTP 注册归一化字段，设置专用 HttpOnly Cookie，支持 me 和退出', async () => {
    await verification.send(EMAIL);
    const response = await app.inject({
      method: 'POST',
      url: '/reader/auth/register',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      payload: JSON.stringify({
        email: 'Reader@Example.Com',
        username: 'Reader_One',
        password: PASSWORD,
        code: lastCode(),
      }),
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ username: 'reader_one' });
    const raw = response.headers['set-cookie'];
    const cookie = Array.isArray(raw) ? raw.join(';') : String(raw);
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/reader');
    expect(cookie).not.toContain('Secure');
    expect(response.headers['cache-control']).toBe('private, no-store');
    const cookieHeader = cookie.split(';')[0] ?? '';
    const me = await app.inject({
      method: 'GET',
      url: '/reader/me',
      headers: { cookie: cookieHeader },
    });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({ username: 'reader_one' });
    const logout = await app.inject({
      method: 'POST',
      url: '/reader/auth/logout',
      headers: { cookie: cookieHeader, origin: ORIGIN },
    });
    expect(logout.statusCode).toBe(204);
    expect(
      (await app.inject({ method: 'GET', url: '/reader/me', headers: { cookie: cookieHeader } }))
        .statusCode,
    ).toBe(401);
  });

  it('HTTP 拒绝无可信 Origin 的写请求，读者 Cookie 无法访问管理接口', async () => {
    const body = JSON.stringify({ identifier: EMAIL, password: PASSWORD });
    for (const origin of [undefined, 'https://untrusted.example']) {
      const response = await app.inject({
        method: 'POST',
        url: '/reader/auth/login',
        headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) },
        payload: body,
      });
      expect(response.statusCode).toBe(403);
    }
    const issued = await register();
    const response = await app.inject({
      method: 'GET',
      url: '/auth/me',
      headers: { cookie: `moelian_reader=${issued.token}` },
    });
    expect(response.statusCode).toBe(401);
  });

  it('后端拒绝中文密码，HTTPS 反代设置 Secure Cookie', async () => {
    const issued = await register();
    const invalid = await app.inject({
      method: 'POST',
      url: '/reader/auth/login',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      payload: JSON.stringify({ identifier: EMAIL, password: '包含中文的密码Password12345' }),
    });
    expect(invalid.statusCode).toBe(400);
    const response = await app.inject({
      method: 'POST',
      url: '/reader/auth/login',
      headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-forwarded-proto': 'https' },
      payload: JSON.stringify({ identifier: EMAIL.toUpperCase(), password: PASSWORD }),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual(issued.reader);
    expect(String(response.headers['set-cookie'])).toContain('Secure');
  });

  it('短密码走正常登录校验并返回账号或密码错误', async () => {
    await register();
    const response = await app.inject({
      method: 'POST',
      url: '/reader/auth/login',
      headers: { origin: ORIGIN, 'content-type': 'application/json' },
      payload: JSON.stringify({ identifier: EMAIL, password: 'short123' }),
    });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ code: 'INVALID_CREDENTIALS' });
  });

  it.runIf(!!REDIS_TEST_URL)('Redis 验证码限流、核销并保留注册冲突后的有效码', async () => {
    const redisApp = await createReaderTestApp(testDb, REDIS_TEST_URL);
    const redis = redisApp.get(RedisService).client;
    const config = redisApp.get(AppConfigService);
    const codes = redisApp.get(ReaderCodeSendingService);
    const accounts = redisApp.get(ReaderRegistrationService);
    const email = `redis-first-${randomUUID()}@example.com`;
    const pending = `redis-next-${randomUUID()}@example.com`;
    const expired = `redis-expiry-${randomUUID()}@example.com`;
    const key = (address: string) => readerCodeRedisKeys(config.auth.jwtSecret, address)[0];

    try {
      await codes.send(email);
      const code = lastCode();
      expect(await redis.hget(key(email), 'code_hash')).toMatch(CODE_DIGEST_PATTERN);
      expect(await redis.pttl(key(email))).toBeGreaterThan(9 * 60_000);
      expect(await testDb.db.readerEmailVerification.count()).toBe(0);
      await expect(codes.send(email)).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });
      await accounts.register({ email, username: 'redis_one', password: PASSWORD, code });
      expect(await redis.exists(key(email))).toBe(0);

      send.mockRejectedValueOnce(new Error('mail unavailable'));
      await expect(codes.send(pending)).rejects.toThrow('mail unavailable');
      await codes.send(pending);
      const pendingCode = lastCode();
      const input = {
        email: pending,
        username: 'redis_one',
        password: PASSWORD,
        code: pendingCode,
      };
      const wrongCode = pendingCode === '000000' ? '111111' : '000000';
      await expect(accounts.register({ ...input, code: wrongCode })).rejects.toMatchObject({
        code: 'READER_CODE_INVALID',
      });
      expect(await redis.hget(key(pending), 'attempts')).toBe('1');
      await expect(accounts.register(input)).rejects.toMatchObject({
        code: 'READER_ACCOUNT_CONFLICT',
      });
      const retry = { ...input, username: 'redis_two' };
      const results = await Promise.allSettled([
        accounts.register(retry),
        accounts.register(retry),
      ]);
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(await testDb.db.reader.count()).toBe(2);
      expect(await redis.exists(key(pending))).toBe(0);

      await codes.send(expired);
      const expiring = {
        email: expired,
        username: 'redis_expiry',
        password: PASSWORD,
        code: lastCode(),
      };
      await redis.pexpire(key(expired), 1);
      await expect(accounts.register(expiring)).rejects.toMatchObject({
        code: 'READER_CODE_INVALID',
      });
    } finally {
      await redis.del(
        ...readerCodeRedisKeys(config.auth.jwtSecret, email),
        ...readerCodeRedisKeys(config.auth.jwtSecret, pending),
        ...readerCodeRedisKeys(config.auth.jwtSecret, expired),
      );
      await redisApp.close();
    }
  });
});
