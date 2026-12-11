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
import { USER_SESSION_TTL_MS } from '#modules/sessions/sessions.constants.ts';
import { SessionsModule } from '#modules/sessions/sessions.module.ts';
import { UserSessionsService } from '#modules/sessions/user-sessions.service.ts';
import { UsersModule } from '#modules/users/users.module.ts';
import { UsersService } from '#modules/users/users.service.ts';
import { AccountStatus } from '@moelian/db';

import { configureApiApp } from '../../../src/app.module.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

const PASSWORD = 'UserPassword!2026';
const EMAIL = 'user@example.com';
const CODE_PATTERN = /\d{6}/;
const CODE_DIGEST_PATTERN = /^[0-9a-f]{64}$/;
const send = vi.fn<MailService['send']>();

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
    expect(first).toEqual({ delivery: 'file', resendAfterSeconds: 60 });

    const stored = await testDb.db.userEmailVerification.findUnique({ where: { email: EMAIL } });
    expect(stored?.code_hash).toMatch(CODE_DIGEST_PATTERN);
    expect(stored?.code_hash).not.toContain(lastCode());

    await expect(users.sendCode(EMAIL)).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });

    await testDb.db.userEmailVerification.delete({ where: { email: EMAIL } });
    send.mockRejectedValueOnce(new Error('SMTP down'));
    await expect(users.sendCode(EMAIL)).rejects.toThrow('SMTP down');
    expect(
      await testDb.db.userEmailVerification.findUnique({ where: { email: EMAIL } }),
    ).toBeNull();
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

    await testDb.db.userEmailVerification.delete({ where: { email: EMAIL } });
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
      await testDb.db.userEmailVerification.findUnique({ where: { email: EMAIL } }),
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

  it('登录支持用户名或邮箱创建会话，拒绝错误密码和禁用账号，并支持轮换与登出', async () => {
    const created = await registerUser(EMAIL, 'user_one');
    const byUsername = await sessions.login({ identifier: 'user_one', password: PASSWORD });
    expect(byUsername.user).toEqual(created);
    expect(await sessions.me(byUsername.token)).toEqual(created);

    const byEmail = await sessions.login(
      { identifier: EMAIL, password: PASSWORD },
      byUsername.token,
    );
    expect(byEmail.user).toEqual(created);
    expect(byEmail.token).not.toBe(byUsername.token);
    await expect(sessions.me(byUsername.token)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(await sessions.me(byEmail.token)).toEqual(created);

    await expect(
      sessions.login({ identifier: 'user_one', password: 'WrongPassword!2026' }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });

    await testDb.db.user.update({
      where: { id: created.id },
      data: { status: AccountStatus.Disabled },
    });
    await expect(sessions.me(byEmail.token)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(
      sessions.login({ identifier: 'user_one', password: PASSWORD }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });

    await testDb.db.user.update({
      where: { id: created.id },
      data: { status: AccountStatus.Active },
    });
    await sessions.logout(byEmail.token);
    await expect(sessions.me(byEmail.token)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('会话剩余有效期不足一半时自动隐式续期', async () => {
    const created = await registerUser(EMAIL, 'sliding_user');
    const loggedIn = await sessions.login({ identifier: 'sliding_user', password: PASSWORD });

    const initial = await testDb.db.userSession.findFirstOrThrow({
      where: { user_id: created.id },
    });
    await sessions.me(loggedIn.token);
    const unchanged = await testDb.db.userSession.findUniqueOrThrow({ where: { id: initial.id } });
    expect(unchanged.expires_at.getTime()).toBe(initial.expires_at.getTime());

    const nearExpiry = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
    await testDb.db.userSession.update({
      where: { id: initial.id },
      data: { expires_at: nearExpiry },
    });

    const beforeRefresh = Date.now();
    await expect(sessions.me(loggedIn.token)).resolves.toEqual(created);
    const refreshed = await testDb.db.userSession.findUniqueOrThrow({ where: { id: initial.id } });
    expect(refreshed.expires_at.getTime()).toBeGreaterThanOrEqual(
      beforeRefresh + USER_SESSION_TTL_MS - 5_000,
    );
  });

  it('HTTP 注册返回用户资料，登录返回 token 并通过 Authorization Bearer 鉴权', async () => {
    const codeRes = await app.inject({
      method: 'POST',
      url: '/user/auth/code',
      payload: { email: EMAIL },
    });
    expect(codeRes.statusCode).toBe(200);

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
      payload: { identifier: 'http_user', password: PASSWORD },
    });
    expect(loginRes.statusCode).toBe(200);
    const loggedIn = loginRes.json<{ token: string; user: { id: number; username: string } }>();
    expect(loggedIn.token).toHaveLength(43);
    expect(loggedIn.user).toEqual(created);

    const meRes = await app.inject({
      method: 'GET',
      url: '/user/me',
      headers: { authorization: `Bearer ${loggedIn.token}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json()).toEqual(created);

    const unauthRes = await app.inject({ method: 'GET', url: '/user/me' });
    expect(unauthRes.statusCode).toBe(401);

    const logoutRes = await app.inject({
      method: 'POST',
      url: '/user/auth/logout',
      headers: { authorization: `Bearer ${loggedIn.token}` },
    });
    expect(logoutRes.statusCode).toBe(204);

    const afterLogoutRes = await app.inject({
      method: 'GET',
      url: '/user/me',
      headers: { authorization: `Bearer ${loggedIn.token}` },
    });
    expect(afterLogoutRes.statusCode).toBe(401);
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
      where: { email: 'expired@example.com' },
      data: { expires_at: expiredAt },
    });

    expect(await sessions.cleanExpired()).toBe(1);
    expect(await users.cleanExpiredCodes()).toBe(1);
  });
});
