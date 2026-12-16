import { NodeAdapter } from '@nestjs/platform-node';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppConfigModule } from '#infra/config/app-config.module.ts';
import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DbModule } from '#infra/db/db.module.ts';
import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { ErrorsModule } from '#infra/errors/errors.module.ts';
import { MailModule } from '#infra/mail/mail.module.ts';
import { MailService } from '#infra/mail/mail.service.ts';
import type { MailMessage } from '#infra/mail/mail.service.ts';
import { ObservabilityModule } from '#infra/observability/observability.module.ts';
import { AppOrpcModule } from '#infra/orpc/orpc.module.ts';
import { SecurityModule } from '#infra/security/security.module.ts';
import { SessionsModule } from '#modules/sessions/sessions.module.ts';
import { UserAuthModule } from '#modules/user-auth/user-auth.module.ts';
import { UsersModule } from '#modules/users/users.module.ts';
import { VerificationModule } from '#modules/verification/verification.module.ts';
import { DAY_MS } from '@moelian/contracts/common';
import { USER_SESSION_COOKIE } from '@moelian/contracts/user';

import { configureApiApp } from '../../../src/app.module.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

const TEST_JWT_SECRET = 'user-auth-e2e-jwt-secret-must-be-at-least-32-chars';
const MAIN_ORIGIN = 'http://localhost:3000';
const ADMIN_ORIGIN = 'http://localhost:5173';
const CODE_PATTERN = /(\d{6})/;
const SESSION_COOKIE_PATTERN = new RegExp(`${USER_SESSION_COOKIE}=([^;]+)`);

const readSetCookieHeader = (headers: Record<string, unknown>): string => {
  const raw = headers['set-cookie'];
  return Array.isArray(raw) ? raw.join('; ') : typeof raw === 'string' ? raw : '';
};

const extractSessionCookie = (headers: Record<string, unknown>) => {
  const raw = readSetCookieHeader(headers);
  const match = SESSION_COOKIE_PATTERN.exec(raw);
  return { raw, token: match?.[1] };
};

describe('UserAuthController HTTP E2E（11 端点与单 Cookie 生命周期）', () => {
  let testDb: PgliteTestDb;
  let app: NestNodeApplication;
  let sentMails: Array<MailMessage>;

  const lastCode = (): string => {
    const mail = sentMails.at(-1);
    const match = mail ? CODE_PATTERN.exec(mail.text) : null;
    if (!match?.[1]) {
      throw new Error('未捕获验证码邮件');
    }
    return match[1];
  };

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    sentMails = [];

    const moduleRef = await Test.createTestingModule({
      imports: [
        AppConfigModule.forRoot({
          env: {
            NODE_ENV: 'test',
            DATABASE_URL: 'postgresql://moelian:moelian@127.0.0.1:5432/moelian_api_test',
            JWT_SECRET: TEST_JWT_SECRET,
            MAIN_ALLOWED_ORIGINS: MAIN_ORIGIN,
            ADMIN_ALLOWED_ORIGINS: ADMIN_ORIGIN,
            MAIL_DRIVER: 'disabled',
          },
        }),
        ObservabilityModule,
        ErrorsModule,
        DbModule,
        MailModule,
        AppOrpcModule,
        SecurityModule,
        SessionsModule,
        VerificationModule,
        UsersModule,
        UserAuthModule,
      ],
    })
      .overrideProvider(DB_CLIENT)
      .useValue(testDb.db)
      .overrideProvider(MailService)
      .useValue({
        send: vi.fn<(msg: MailMessage) => Promise<void>>().mockImplementation(async (msg) => {
          sentMails.push(msg);
        }),
      })
      .compile();

    app = moduleRef.createNestApplication<NestNodeApplication>(new NodeAdapter(), {
      bodyParser: false,
    });
    configureApiApp(app, app.get(AppConfigService));
    await app.init();
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
    sentMails.length = 0;
  });

  afterAll(async () => {
    await app.close();
    await testDb.close();
  });

  it('走通查重 → 发码 → 注册 → 登录 → 会话恢复/滑动续期/失效自清 → 改昵称 → 改密 → 找回 → 登出 → 验密注销全流程', async () => {
    const jsonHeaders = {
      'content-type': 'application/json',
      origin: MAIN_ORIGIN,
    };

    // 1. 游客态 session 返回 200 null 且带 Cache-Control: private, no-store
    const guestSession = await app.inject({
      method: 'GET',
      url: '/user/auth/session',
      headers: { origin: MAIN_ORIGIN },
    });
    expect(guestSession.statusCode).toBe(200);
    expect(guestSession.headers['cache-control']).toBe('private, no-store');
    expect(guestSession.json()).toBeNull();

    // 2. 查重 + 发码 + 注册
    const checkRes = await app.inject({
      method: 'POST',
      url: '/user/auth/register/check',
      headers: jsonHeaders,
      payload: JSON.stringify({ username: 'Reader_A', email: 'ReaderA@example.com' }),
    });
    expect(checkRes.statusCode).toBe(200);
    expect(checkRes.json()).toEqual({ username: false, email: false });

    const codeRes = await app.inject({
      method: 'POST',
      url: '/user/auth/code',
      headers: jsonHeaders,
      payload: JSON.stringify({ email: 'ReaderA@example.com', purpose: 'register' }),
    });
    expect(codeRes.statusCode).toBe(200);
    expect(codeRes.json()).toEqual({ resendAfterSeconds: 60 });

    const registerRes = await app.inject({
      method: 'POST',
      url: '/user/auth/register',
      headers: jsonHeaders,
      payload: JSON.stringify({
        username: 'Reader_A',
        email: 'ReaderA@example.com',
        password: 'Password123',
        code: lastCode(),
      }),
    });
    expect(registerRes.statusCode).toBe(201);
    const createdProfile = registerRes.json<{
      id: number;
      username: string;
      nickname: string;
      email: string;
    }>();
    expect(createdProfile).toMatchObject({
      username: 'reader_a',
      nickname: 'reader_a',
      email: 'readera@example.com',
    });

    // 3. 登录下发单一 HttpOnly Cookie（Path=/user）
    const loginRes = await app.inject({
      method: 'POST',
      url: '/user/auth/login',
      headers: jsonHeaders,
      payload: JSON.stringify({ account: 'ReaderA@example.com', password: 'Password123' }),
    });
    expect(loginRes.statusCode).toBe(200);
    expect(loginRes.headers['cache-control']).toBe('private, no-store');
    expect(loginRes.json()).toEqual(createdProfile);
    const sessionCookie = extractSessionCookie(loginRes.headers);
    expect(sessionCookie.token).toBeTruthy();
    expect(sessionCookie.raw).toContain('HttpOnly');
    expect(sessionCookie.raw).toContain('SameSite=Lax');
    expect(sessionCookie.raw).toContain('Path=/user');

    // 4. GET /user/me 与 GET /user/auth/session 正常识别
    const meRes = await app.inject({
      method: 'GET',
      url: '/user/me',
      headers: { cookie: `${USER_SESSION_COOKIE}=${sessionCookie.token}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json()).toEqual(createdProfile);

    // 5. 滑动续期：将数据库 expires_at 调近至 2 天后，调用 session 自动刷新 Cookie
    await testDb.db.userSession.updateMany({
      where: { user_id: createdProfile.id },
      data: { expires_at: new Date(Date.now() + 2 * DAY_MS) },
    });
    const renewedSession = await app.inject({
      method: 'GET',
      url: '/user/auth/session',
      headers: { cookie: `${USER_SESSION_COOKIE}=${sessionCookie.token}` },
    });
    expect(renewedSession.statusCode).toBe(200);
    expect(extractSessionCookie(renewedSession.headers).raw).toContain('Max-Age=');

    // 6. 修改昵称（跨 Origin 被 403 拦截；主站 Origin 正常更新）
    const crossOriginPatch = await app.inject({
      method: 'PATCH',
      url: '/user/me',
      headers: {
        'content-type': 'application/json',
        origin: ADMIN_ORIGIN,
        cookie: `${USER_SESSION_COOKIE}=${sessionCookie.token}`,
      },
      payload: JSON.stringify({ nickname: '非法来源' }),
    });
    expect(crossOriginPatch.statusCode).toBe(403);

    const patchRes = await app.inject({
      method: 'PATCH',
      url: '/user/me',
      headers: {
        ...jsonHeaders,
        cookie: `${USER_SESSION_COOKIE}=${sessionCookie.token}`,
      },
      payload: JSON.stringify({ nickname: '花间墨莲' }),
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json()).toMatchObject({ nickname: '花间墨莲' });

    // 7. 退出登录清理 Cookie，重放旧 Cookie 到 session 自动清理并返回 200 null
    const logoutRes = await app.inject({
      method: 'POST',
      url: '/user/auth/logout',
      headers: {
        origin: MAIN_ORIGIN,
        cookie: `${USER_SESSION_COOKIE}=${sessionCookie.token}`,
      },
    });
    expect(logoutRes.statusCode).toBe(204);
    expect(readSetCookieHeader(logoutRes.headers)).toContain('Expires=Thu, 01 Jan 1970');

    const deadReplay = await app.inject({
      method: 'GET',
      url: '/user/auth/session',
      headers: { cookie: `${USER_SESSION_COOKIE}=${sessionCookie.token}` },
    });
    expect(deadReplay.statusCode).toBe(200);
    expect(deadReplay.json()).toBeNull();
    expect(readSetCookieHeader(deadReplay.headers)).toContain('Expires=Thu, 01 Jan 1970');

    // 8. 重新登录 → 修改密码（清 Cookie + 全端撤销）
    const secondLoginRes = await app.inject({
      method: 'POST',
      url: '/user/auth/login',
      headers: jsonHeaders,
      payload: JSON.stringify({ account: 'reader_a', password: 'Password123' }),
    });
    const secondLoginToken = extractSessionCookie(secondLoginRes.headers).token;

    const changePwdRes = await app.inject({
      method: 'POST',
      url: '/user/auth/password/change',
      headers: {
        ...jsonHeaders,
        cookie: `${USER_SESSION_COOKIE}=${secondLoginToken}`,
      },
      payload: JSON.stringify({
        currentPassword: 'Password123',
        newPassword: 'Password456',
      }),
    });
    expect(changePwdRes.statusCode).toBe(204);
    expect(readSetCookieHeader(changePwdRes.headers)).toContain('Expires=Thu, 01 Jan 1970');

    // 9. 找回密码重置
    const resetCodeRes = await app.inject({
      method: 'POST',
      url: '/user/auth/code',
      headers: jsonHeaders,
      payload: JSON.stringify({ email: 'readera@example.com', purpose: 'reset_password' }),
    });
    expect(resetCodeRes.statusCode).toBe(200);

    const resetRes = await app.inject({
      method: 'POST',
      url: '/user/auth/password/reset',
      headers: jsonHeaders,
      payload: JSON.stringify({
        email: 'readera@example.com',
        code: lastCode(),
        newPassword: 'Password789',
      }),
    });
    expect(resetRes.statusCode).toBe(204);

    // 10. 用新密码登录 → 验密注销账号（软删 + 清 Cookie）→ 查重恢复可用
    const finalLogin = await app.inject({
      method: 'POST',
      url: '/user/auth/login',
      headers: jsonHeaders,
      payload: JSON.stringify({ account: 'reader_a', password: 'Password789' }),
    });
    expect(finalLogin.statusCode).toBe(200);
    const finalToken = extractSessionCookie(finalLogin.headers).token;

    const deleteRes = await app.inject({
      method: 'POST',
      url: '/user/me/delete',
      headers: {
        ...jsonHeaders,
        cookie: `${USER_SESSION_COOKIE}=${finalToken}`,
      },
      payload: JSON.stringify({ currentPassword: 'Password789' }),
    });
    expect(deleteRes.statusCode).toBe(204);
    expect(readSetCookieHeader(deleteRes.headers)).toContain('Expires=Thu, 01 Jan 1970');

    const checkAfterDelete = await app.inject({
      method: 'POST',
      url: '/user/auth/register/check',
      headers: jsonHeaders,
      payload: JSON.stringify({ username: 'reader_a', email: 'readera@example.com' }),
    });
    expect(checkAfterDelete.statusCode).toBe(200);
    expect(checkAfterDelete.json()).toEqual({ username: false, email: false });
  });

  it('4 KiB bodyLimit 拦截超长请求体（413）且管理端 Origin 不可带凭据跨域调用 /user/*', async () => {
    const oversized = await app.inject({
      method: 'POST',
      url: '/user/auth/login',
      headers: {
        'content-type': 'application/json',
        origin: MAIN_ORIGIN,
      },
      payload: JSON.stringify({ account: 'a'.repeat(5_000), password: 'Password123' }),
    });
    expect(oversized.statusCode).toBe(413);

    const adminCrossOrigin = await app.inject({
      method: 'POST',
      url: '/user/auth/register/check',
      headers: {
        'content-type': 'application/json',
        origin: ADMIN_ORIGIN,
      },
      payload: JSON.stringify({ username: 'reader_b' }),
    });
    expect(adminCrossOrigin.statusCode).toBe(403);
    expect(adminCrossOrigin.headers['access-control-allow-origin']).toBeUndefined();
  });
});
