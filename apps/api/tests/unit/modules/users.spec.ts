import { argon2Sync, createHash } from 'node:crypto';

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
import { SecurityModule } from '#infra/security/security.module.ts';
import { StorageModule } from '#infra/storage/storage.module.ts';
import { AuthModule } from '#modules/auth/auth.module.ts';
import {
  USER_ACCESS_TTL_SECONDS,
  USER_REFRESH_TTL_MS,
} from '#modules/sessions/sessions.constants.ts';
import { SessionsModule } from '#modules/sessions/sessions.module.ts';
import { SessionsRepository } from '#modules/sessions/sessions.repository.ts';
import { UserSessionsService } from '#modules/sessions/user-sessions.service.ts';
import { UsersModule } from '#modules/users/users.module.ts';
import { UsersService } from '#modules/users/users.service.ts';
import { VerificationService } from '#modules/verification/verification.service.ts';
import { USER_ACCESS_COOKIE, USER_REFRESH_COOKIE } from '@moelian/contracts/user';
import type { UserAuthResponse } from '@moelian/contracts/user';
import { AccountStatus } from '@moelian/db';

import { configureApiApp } from '../../../src/app.module.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

const PASSWORD = 'UserPassword!2026';
const EMAIL = 'user@example.com';
const CODE_PATTERN = /\d{6}/;
const BCRYPT_HASH_PREFIX = /^\$2[ab]\$/;
const CODE_DIGEST_PATTERN = /^[0-9a-f]{64}$/;
const send = vi.fn<MailService['send']>();

const COOKIE_SEPARATOR = /,\s*(?=moelian_user_)/;
const readCookie = (raw: unknown, name: string) => {
  const value = String(raw)
    .split(COOKIE_SEPARATOR)
    .find((part) => part.startsWith(name + '='));
  if (!value) throw new Error('缺少 Cookie ' + name);
  return value;
};

const lastCode = (): string => {
  const message = send.mock.calls.at(-1)?.[0];
  const code = message?.text.match(CODE_PATTERN)?.[0];
  if (!code) throw new Error('测试邮箱没有收到验证码');
  return code;
};

describe('用户注册（users）与用户会话（sessions）', () => {
  let testDb: PgliteTestDb;
  let app: NestNodeApplication;
  let users: UsersService;
  let verification: VerificationService;
  let sessions: UserSessionsService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppConfigModule.forRoot({
          env: {
            DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/moelian_api_test',
            JWT_SECRET: 'user-test-secret-for-isolated-database-only',
            NODE_ENV: 'test',
          },
        }),
        ObservabilityModule,
        ErrorsModule,
        DbModule,
        AppOrpcModule,
        SecurityModule,
        StorageModule,
        AuthModule,
        UsersModule,
        SessionsModule,
      ],
    })
      .overrideProvider(DB_CLIENT)
      .useValue(testDb.db)
      .overrideProvider(MailService)
      .useValue({ send })
      .compile();

    app = moduleRef.createNestApplication<NestNodeApplication>(
      new NodeAdapter({ trustProxy: 'loopback' }),
      { bodyParser: false },
    );
    configureApiApp(app, app.get(AppConfigService));
    await app.init();

    users = app.get(UsersService);
    verification = app.get(VerificationService);
    sessions = app.get(UserSessionsService);
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
    send.mockReset().mockResolvedValue('file');
  });

  afterAll(async () => {
    await app.close();
    await testDb.close();
  });

  const registerUser = async (email = EMAIL, username = 'user_one') => {
    await users.sendCode(email);
    return users.register({ email, username, password: PASSWORD, code: lastCode() });
  };

  it('发送验证码落摘要并受 60 秒冷却限制，发信失败自动释放预留', async () => {
    const first = await users.sendCode(EMAIL);
    expect(first).toMatchObject({ status: 'PENDING', resendAfterSeconds: 60 });
    await vi.waitFor(async () => {
      expect(await verification.codeStatus(first.requestId)).toEqual({
        status: 'SENT',
        delivery: 'file',
      });
    });
    const code = lastCode();
    const message = send.mock.lastCall?.[0];
    expect(message?.html).toContain('注册验证码</h1>');
    expect(message?.html).toContain(`>${code}</p>`);
    expect(message?.html).toContain('请在 10 分钟内使用此验证码。');

    const stored = await testDb.db.userEmailVerification.findUnique({
      where: { email_purpose: { email: EMAIL, purpose: 'REGISTER' } },
    });
    expect(stored?.code_hash).toMatch(CODE_DIGEST_PATTERN);
    expect(stored?.code_hash).not.toContain(code);

    await expect(users.sendCode(EMAIL)).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });

    await testDb.db.userEmailVerification.delete({
      where: { email_purpose: { email: EMAIL, purpose: 'REGISTER' } },
    });
    send.mockRejectedValueOnce(new Error('SMTP down'));
    const failed = await users.sendCode(EMAIL);
    await vi.waitFor(async () => {
      expect(await verification.codeStatus(failed.requestId)).toEqual({ status: 'FAILED' });
    });
    const retry = await users.sendCode(EMAIL);
    expect(retry.requestId).not.toBe(failed.requestId);
    await vi.waitFor(async () => {
      expect(await verification.codeStatus(retry.requestId)).toMatchObject({ status: 'SENT' });
    });
  });

  it('后台发送未完成时先返回，禁止核销，超时重发后旧任务不能覆盖新记录', async () => {
    const pending = Promise.withResolvers<'smtp'>();
    send.mockReturnValueOnce(pending.promise);
    const first = await users.sendCode(EMAIL);
    expect(await verification.codeStatus(first.requestId)).toEqual({ status: 'PENDING' });
    await expect(
      users.register({ email: EMAIL, username: 'user_one', password: PASSWORD, code: lastCode() }),
    ).rejects.toMatchObject({ code: 'USER_CODE_INVALID' });
    await testDb.db.userEmailVerification.update({
      where: { email_purpose: { email: EMAIL, purpose: 'REGISTER' } },
      data: { requested_at: new Date(Date.now() - 61000) },
    });
    expect(await verification.codeStatus(first.requestId)).toEqual({ status: 'FAILED' });
    const next = await users.sendCode(EMAIL);
    pending.resolve('smtp');
    await vi.waitFor(async () => {
      expect(await verification.codeStatus(next.requestId)).toEqual({
        status: 'SENT',
        delivery: 'file',
      });
    });
  });

  it('注册仅创建用户不签发会话，验证码支持错误计数上限且核销后不可重放', async () => {
    await users.sendCode(EMAIL);
    const validCode = lastCode();
    const wrongCode = validCode === '000000' ? '111111' : '000000';

    for (let i = 0; i < 5; i += 1) {
      await expect(
        users.register({ email: EMAIL, username: 'user_one', password: PASSWORD, code: wrongCode }),
      ).rejects.toMatchObject({ code: 'USER_CODE_INVALID' });
    }

    await expect(
      users.register({ email: EMAIL, username: 'user_one', password: PASSWORD, code: validCode }),
    ).rejects.toMatchObject({ code: 'USER_CODE_INVALID' });

    await testDb.db.userEmailVerification.delete({
      where: { email_purpose: { email: EMAIL, purpose: 'REGISTER' } },
    });
    await users.sendCode(EMAIL);
    const nextCode = lastCode();
    const created = await users.register({
      email: EMAIL,
      username: 'user_one',
      password: PASSWORD,
      code: nextCode,
    });
    expect(created.username).toBe('user_one');
    expect(await testDb.db.userSession.count()).toBe(0);
    expect(
      await testDb.db.userEmailVerification.findUnique({
        where: { email_purpose: { email: EMAIL, purpose: 'REGISTER' } },
      }),
    ).toBeNull();

    await expect(
      users.register({
        email: EMAIL,
        username: 'user_two',
        password: PASSWORD,
        code: nextCode,
      }),
    ).rejects.toMatchObject({ code: 'USER_CODE_INVALID' });
  });

  it('同一邮箱的找回码与注册码互不覆盖，未注册邮箱不发邮件', async () => {
    const skipped = await users.sendCode(EMAIL, 'RESET_PASSWORD');
    expect(await verification.codeStatus(skipped.requestId)).toEqual({ status: 'PROCESSED' });
    expect(send).not.toHaveBeenCalled();
    const registration = await users.sendCode(EMAIL);
    expect(await testDb.db.userEmailVerification.count()).toBe(2);
    await vi.waitFor(async () =>
      expect(await verification.codeStatus(registration.requestId)).toMatchObject({
        status: 'SENT',
      }),
    );
    await expect(
      users.register({ email: EMAIL, username: 'user_one', password: PASSWORD, code: lastCode() }),
    ).resolves.toMatchObject({ username: 'user_one' });
    expect(await testDb.db.userEmailVerification.count()).toBe(1);
  });

  it('重置码不能注册，撤销会话失败时回滚新密码和验证码核销', async () => {
    await registerUser();
    const session = await sessions.login({ identifier: EMAIL, password: PASSWORD });
    const request = await users.sendCode(EMAIL, 'RESET_PASSWORD');
    await vi.waitFor(async () =>
      expect(await verification.codeStatus(request.requestId)).toEqual({ status: 'PROCESSED' }),
    );
    const code = lastCode();
    await expect(
      users.register({ username: 'other_user', email: EMAIL, password: PASSWORD, code }),
    ).rejects.toMatchObject({ code: 'USER_CODE_INVALID' });
    const input = { email: EMAIL, code, newPassword: PASSWORD + '-new' };
    const revoke = vi
      .spyOn(app.get(SessionsRepository), 'revokeAllInTx')
      .mockRejectedValueOnce(new Error('rollback'));
    try {
      await expect(sessions.resetPassword(input)).rejects.toThrow('rollback');
    } finally {
      revoke.mockRestore();
    }
    expect((await sessions.me(session.accessToken)).user).toEqual(session.response.user);
    await expect(sessions.login({ identifier: EMAIL, password: PASSWORD })).resolves.toMatchObject({
      response: { user: session.response.user },
    });
    await expect(sessions.resetPassword(input)).resolves.toBeUndefined();
  });

  it('找回密码核销一次，错误计数生效，原密码和所有设备会话立即失效', async () => {
    await registerUser();
    const first = await sessions.login({ identifier: EMAIL, password: PASSWORD });
    const second = await sessions.login({ identifier: EMAIL, password: PASSWORD });
    const request = await app.inject({
      method: 'POST',
      url: '/user/auth/code',
      payload: { email: EMAIL, purpose: 'RESET_PASSWORD' },
    });
    expect(request.statusCode).toBe(202);
    const { requestId } = request.json<{ requestId: string }>();
    await vi.waitFor(async () =>
      expect(await verification.codeStatus(requestId)).toEqual({ status: 'PROCESSED' }),
    );
    expect(send.mock.lastCall?.[0].html).toContain('重置密码验证码');
    const code = lastCode();
    const newPassword = PASSWORD + '1';
    const reset = (value: string) =>
      app.inject({
        method: 'POST',
        url: '/user/auth/password/reset',
        payload: { email: EMAIL, code: value, newPassword },
      });
    expect((await reset(code === '000000' ? '111111' : '000000')).statusCode).toBe(400);
    expect((await testDb.db.userEmailVerification.findFirstOrThrow()).attempts).toBe(1);
    await expect(sessions.me(first.accessToken)).resolves.toMatchObject({
      user: first.response.user,
    });
    expect((await reset(code)).statusCode).toBe(204);
    expect((await reset(code)).statusCode).toBe(400);
    for (const item of [first, second]) {
      await expect(sessions.me(item.accessToken)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
      await expect(sessions.refresh(item.refreshToken)).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
    }
    await expect(sessions.login({ identifier: EMAIL, password: PASSWORD })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
    });
    await expect(
      sessions.login({ identifier: EMAIL, password: newPassword }),
    ).resolves.toMatchObject({ response: { user: first.response.user } });
  });

  it('改密要求可信来源、有效会话及正确原密码，成功清除双 Cookie 和未用找回码', async () => {
    const user = await registerUser();
    const first = await sessions.login({ identifier: EMAIL, password: PASSWORD });
    const other = await sessions.login({ identifier: EMAIL, password: PASSWORD });
    const request = await users.sendCode(EMAIL, 'RESET_PASSWORD');
    await vi.waitFor(async () =>
      expect(await verification.codeStatus(request.requestId)).toEqual({ status: 'PROCESSED' }),
    );
    const newPassword = PASSWORD + '2';
    const change = (
      currentPassword: string,
      token = first.accessToken,
      origin = 'http://localhost:3000',
    ) =>
      app.inject({
        method: 'POST',
        url: '/user/auth/password/change',
        headers: { origin, cookie: USER_ACCESS_COOKIE + '=' + token },
        payload: { currentPassword, newPassword },
      });
    expect((await change(PASSWORD, '')).statusCode).toBe(401);
    expect((await change(PASSWORD, first.accessToken, 'https://other.example')).statusCode).toBe(
      403,
    );
    expect((await change('bad')).statusCode).toBe(400);
    expect(await sessions.me(other.accessToken)).toMatchObject({ user });
    const changed = await change(PASSWORD);
    expect(changed.statusCode).toBe(204);
    expect(readCookie(changed.headers['set-cookie'], USER_ACCESS_COOKIE)).toContain('Path=/user;');
    expect(readCookie(changed.headers['set-cookie'], USER_REFRESH_COOKIE)).toContain(
      'Path=/user/auth',
    );
    expect(await testDb.db.userEmailVerification.count()).toBe(0);
    expect(await testDb.db.userSession.count({ where: { revoked_at: null } })).toBe(0);
    await expect(sessions.refresh(other.refreshToken)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(sessions.me(first.accessToken)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(
      sessions.login({ identifier: EMAIL, password: newPassword }),
    ).resolves.toMatchObject({ response: { user } });
  });

  it('旧读者账号可用原密码登录，验证成功后升级为 bcrypt', async () => {
    const nonce = Buffer.alloc(16, 1);
    const digest = argon2Sync('argon2id', {
      message: PASSWORD,
      nonce,
      memory: 19456,
      passes: 2,
      parallelism: 1,
      tagLength: 32,
    });
    const oldHash = `$argon2id$v=19$m=19456,t=2,p=1$${nonce.toString('base64')}$${digest.toString('base64')}`;
    const user = await testDb.db.user.create({
      data: { username: 'legacy_reader', email: EMAIL, password_hash: oldHash },
    });

    await expect(
      users.verifyCredentials({ identifier: EMAIL, password: 'different-phrase' }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    const unchanged = await testDb.db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(unchanged.password_hash).toBe(oldHash);

    const issued = await sessions.login({ identifier: EMAIL, password: PASSWORD });
    expect(issued.response.user).toEqual({ id: user.id, username: user.username });
    const updated = await testDb.db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(updated.password_hash).toMatch(BCRYPT_HASH_PREFIX);
    await expect(
      users.verifyCredentials({ identifier: EMAIL, password: PASSWORD }),
    ).resolves.toMatchObject({ profile: issued.response.user });
  });

  it('注册查重与唯一冲突报错准确区分用户名和邮箱冲突', async () => {
    await registerUser(EMAIL, 'user_one');

    expect(
      await users.checkRegistration({ username: 'user_one', email: 'other@example.com' }),
    ).toEqual({ username: true, email: false });
    expect(await users.checkRegistration({ username: 'fresh_name', email: EMAIL })).toEqual({
      username: false,
      email: true,
    });

    await expect(users.sendCode(EMAIL)).rejects.toMatchObject({
      code: 'USER_ACCOUNT_CONFLICT',
      data: { username: false, email: true },
    });

    await users.sendCode('second@example.com');
    await expect(
      users.register({
        email: 'second@example.com',
        username: 'user_one',
        password: PASSWORD,
        code: lastCode(),
      }),
    ).rejects.toMatchObject({
      code: 'USER_ACCOUNT_CONFLICT',
      data: { username: true, email: false },
    });
  });

  it('按用户名或邮箱登录，重新登录、禁用与退出使旧令牌失效', async () => {
    const created = await registerUser();
    const first = await sessions.login({ identifier: 'user_one', password: PASSWORD });
    expect(first.response.user).toEqual(created);
    expect((await sessions.me(first.accessToken)).user).toEqual(created);

    const { response, accessToken, refreshToken } = await sessions.login(
      { identifier: EMAIL, password: PASSWORD },
      first.refreshToken,
    );
    expect(response.user).toEqual(created);
    expect(accessToken).not.toBe(first.accessToken);
    await expect(sessions.me(first.accessToken)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(sessions.refresh(first.refreshToken)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(sessions.me(accessToken)).resolves.toMatchObject({ user: created });
    await expect(
      sessions.login({ identifier: 'user_one', password: 'wrong-phrase' }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });

    await testDb.db.user.update({
      where: { id: created.id },
      data: { status: AccountStatus.Disabled },
    });
    await expect(sessions.me(accessToken)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(sessions.refresh(refreshToken)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(
      sessions.login({ identifier: 'user_one', password: PASSWORD }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });

    await testDb.db.user.update({
      where: { id: created.id },
      data: { status: AccountStatus.Active },
    });
    await sessions.logout(refreshToken);
    await expect(sessions.me(accessToken)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(sessions.refresh(refreshToken)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('普通读取不写库，访问令牌到期后仅能用刷新令牌续签，过期会话不可续签', async () => {
    const created = await registerUser();
    const { response, accessToken, refreshToken } = await sessions.login({
      identifier: EMAIL,
      password: PASSWORD,
    });
    expect(response.expiresIn).toBe(USER_ACCESS_TTL_SECONDS);
    const initial = await testDb.db.userSession.findFirstOrThrow();
    expect(initial.token_hash).toBe(createHash('sha256').update(refreshToken).digest('hex'));
    await expect(sessions.me(refreshToken)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(sessions.refresh(accessToken)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(sessions.me(accessToken + 'x')).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });

    const nearExpiry = new Date(Date.now() + 2 * USER_ACCESS_TTL_SECONDS * 1000);
    await testDb.db.userSession.update({
      where: { id: initial.id },
      data: { expires_at: nearExpiry },
    });
    await expect(sessions.me(accessToken)).resolves.toMatchObject({ user: created });
    expect((await testDb.db.userSession.findFirstOrThrow()).expires_at).toEqual(nearExpiry);

    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(Date.now() + (USER_ACCESS_TTL_SECONDS + 1) * 1000);
      await expect(sessions.me(accessToken)).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
      const fresh = await sessions.refresh(refreshToken);
      expect(fresh.response.user).toEqual(created);
      expect(fresh.refreshToken).not.toBe(refreshToken);
      await expect(sessions.me(fresh.accessToken)).resolves.toMatchObject({ user: created });
      const stored = await testDb.db.userSession.findFirstOrThrow();
      expect(stored.expires_at.getTime()).toBe(Date.now() + USER_REFRESH_TTL_MS);
      vi.setSystemTime(stored.expires_at);
      await expect(sessions.refresh(fresh.refreshToken)).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('同一刷新令牌只能轮换一次，并发失败不会撤销胜出的会话', async () => {
    await registerUser();
    const { refreshToken } = await sessions.login({ identifier: EMAIL, password: PASSWORD });
    const results = await Promise.allSettled([
      sessions.refresh(refreshToken),
      sessions.refresh(refreshToken),
    ]);
    const winners = results.filter((result) => result.status === 'fulfilled');
    expect(winners).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected')?.reason).toMatchObject({
      code: 'UNAUTHORIZED',
    });
    const winner = winners[0]?.value;
    expect(winner?.refreshToken).not.toBe(refreshToken);
    await expect(sessions.refresh(refreshToken)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(sessions.refresh(winner?.refreshToken)).resolves.toBeDefined();
    expect(await testDb.db.userSession.count()).toBe(1);
  });

  const restore = (cookie: string) =>
    app.inject({ method: 'GET', url: '/user/auth/session', headers: { cookie } });

  it('会话恢复区分游客、仅剩刷新令牌和已登录用户', async () => {
    const guest = await restore('');
    expect(guest.statusCode).toBe(200);
    expect(guest.json()).toBeNull();
    expect(guest.headers['cache-control']).toContain('no-store');
    const user = await registerUser();
    const issued = await sessions.login({ identifier: EMAIL, password: PASSWORD });
    expect((await restore(USER_REFRESH_COOKIE + '=' + issued.refreshToken)).statusCode).toBe(401);
    expect((await restore(USER_ACCESS_COOKIE + '=' + issued.accessToken)).json()).toMatchObject({
      user,
    });
    await expect(sessions.refresh(issued.refreshToken)).resolves.toMatchObject({
      response: { user },
    });
  });

  it('HTTP 登录与续签通过 HttpOnly Cookie 轮换，访问只认用户 Cookie，退出撤销整条会话', async () => {
    const codeRes = await app.inject({
      method: 'POST',
      url: '/user/auth/code',
      payload: { email: EMAIL },
    });
    expect(codeRes.statusCode).toBe(202);
    const { requestId } = codeRes.json<{ requestId: string }>();
    await vi.waitFor(async () => {
      const status = await app.inject({
        method: 'POST',
        url: '/user/auth/code/status',
        payload: { requestId },
      });
      expect(status.json()).toEqual({ status: 'SENT', delivery: 'file' });
    });

    const registerRes = await app.inject({
      method: 'POST',
      url: '/user/auth/register',
      payload: {
        username: 'http_user',
        email: EMAIL,
        password: PASSWORD,
        code: lastCode(),
      },
    });
    expect(registerRes.statusCode).toBe(201);
    expect(registerRes.headers['set-cookie']).toBeUndefined();
    const created = registerRes.json<{ id: number; username: string }>();
    expect(created.username).toBe('http_user');

    const loginRes = await app.inject({
      method: 'POST',
      url: '/user/auth/login',
      headers: { origin: 'http://localhost:3000', 'x-forwarded-proto': 'https' },
      payload: { identifier: 'http_user', password: PASSWORD },
    });
    expect(loginRes.statusCode).toBe(200);
    const loggedIn = loginRes.json<UserAuthResponse>();
    expect(loggedIn.user).toEqual(created);
    expect(loggedIn).not.toHaveProperty('refreshToken');
    expect(loggedIn).not.toHaveProperty('token');
    expect(loginRes.headers['cache-control']).toContain('no-store');
    expect(loggedIn).not.toHaveProperty('accessToken');
    const cookie = readCookie(loginRes.headers['set-cookie'], USER_REFRESH_COOKIE);
    const access = readCookie(loginRes.headers['set-cookie'], USER_ACCESS_COOKIE);
    expect(access).toContain('HttpOnly');
    expect(access).toContain('Secure');
    expect(access).toContain('SameSite=Lax');
    expect(access).toContain('Path=/user;');
    expect(access).toContain('Max-Age=' + String(USER_ACCESS_TTL_SECONDS));
    expect(cookie).toContain(USER_REFRESH_COOKIE + '=');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Lax');
    expect(cookie).toContain('Path=/user/auth');
    expect(cookie).toContain('Max-Age=' + String(USER_REFRESH_TTL_MS / 1000));

    const me = (token: string) =>
      app.inject({
        method: 'GET',
        url: '/user/me',
        headers: { cookie: token.split(';')[0] ?? '' },
      });
    expect((await me(access)).json()).toMatchObject({ user: created });
    const bearer = 'Bearer ' + (access.split(';')[0] ?? '').slice(USER_ACCESS_COOKIE.length + 1);
    expect(
      (await app.inject({ method: 'GET', url: '/user/me', headers: { authorization: bearer } }))
        .statusCode,
    ).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/user/me' })).statusCode).toBe(401);
    const admin = await app.inject({
      method: 'GET',
      url: '/auth/me',
      headers: { authorization: bearer },
    });
    expect(admin.statusCode).toBe(401);

    const refresh = (raw: string, origin = 'http://localhost:3000') =>
      app.inject({
        method: 'POST',
        url: '/user/auth/refresh',
        headers: { cookie: raw.split(';')[0] ?? '', origin },
      });
    expect((await refresh('')).statusCode).toBe(401);
    expect((await refresh(cookie, 'https://other.example')).statusCode).toBe(403);
    const rotated = await refresh(cookie);
    expect(rotated.statusCode).toBe(200);
    const next = rotated.json<UserAuthResponse>();
    expect(next).not.toHaveProperty('accessToken');
    expect(next).not.toHaveProperty('refreshToken');
    const nextAccess = readCookie(rotated.headers['set-cookie'], USER_ACCESS_COOKIE);
    expect(nextAccess.split(';')[0]).not.toBe(access.split(';')[0]);
    expect((await me(nextAccess)).statusCode).toBe(200);
    expect(next.user).toEqual(created);
    const newCookie = readCookie(rotated.headers['set-cookie'], USER_REFRESH_COOKIE);
    expect(newCookie).not.toBe(cookie);
    const stale = await refresh(cookie);
    expect(stale.statusCode).toBe(401);
    expect(stale.headers['set-cookie']).toBeUndefined();

    const deniedLogout = await app.inject({
      method: 'POST',
      url: '/user/auth/logout',
      headers: { cookie: newCookie.split(';')[0] ?? '' },
    });
    expect(deniedLogout.statusCode).toBe(403);
    expect(deniedLogout.headers['set-cookie']).toBeUndefined();
    expect((await me(nextAccess)).statusCode).toBe(200);
    const logoutRes = await app.inject({
      method: 'POST',
      url: '/user/auth/logout',
      headers: { origin: 'http://localhost:3000', cookie: newCookie.split(';')[0] ?? '' },
    });
    expect(logoutRes.statusCode).toBe(204);
    expect(readCookie(logoutRes.headers['set-cookie'], USER_ACCESS_COOKIE)).toContain(
      'Path=/user;',
    );
    expect(readCookie(logoutRes.headers['set-cookie'], USER_REFRESH_COOKIE)).toContain(
      'Path=/user/auth',
    );
    expect((await me(nextAccess)).statusCode).toBe(401);
    expect((await me(access)).statusCode).toBe(401);
    expect((await refresh(newCookie)).statusCode).toBe(401);
  });

  it('过期会话与过期验证码可通过 cleanExpired 清理', async () => {
    const created = await registerUser(EMAIL, 'cleanup_user');
    await sessions.login({ identifier: 'cleanup_user', password: PASSWORD });
    const expiredAt = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    await testDb.db.userSession.updateMany({
      where: { user_id: created.id },
      data: { expires_at: expiredAt },
    });

    await users.sendCode('expired@example.com');
    await testDb.db.userEmailVerification.update({
      where: { email_purpose: { email: 'expired@example.com', purpose: 'REGISTER' } },
      data: { expires_at: expiredAt },
    });

    expect(await sessions.cleanExpired()).toBe(1);
    expect(await verification.cleanExpiredCodes()).toBe(1);
  });
});
