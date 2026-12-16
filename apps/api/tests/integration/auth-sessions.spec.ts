import { NodeAdapter } from '@nestjs/platform-node';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import bcrypt from 'bcrypt';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AppConfigModule } from '#infra/config/app-config.module.ts';
import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DbModule } from '#infra/db/db.module.ts';
import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { ErrorsModule } from '#infra/errors/errors.module.ts';
import { MailModule } from '#infra/mail/mail.module.ts';
import { ObservabilityModule } from '#infra/observability/observability.module.ts';
import { AppOrpcModule } from '#infra/orpc/orpc.module.ts';
import { SecurityModule } from '#infra/security/security.module.ts';
import { StorageModule } from '#infra/storage/storage.module.ts';
import { AdminsModule } from '#modules/admins/admins.module.ts';
import { AuthModule } from '#modules/auth/auth.module.ts';
import { SessionsModule } from '#modules/sessions/sessions.module.ts';
import { UserAuthModule } from '#modules/user-auth/user-auth.module.ts';
import { UsersModule } from '#modules/users/users.module.ts';
import { VerificationModule } from '#modules/verification/verification.module.ts';
import { USER_SESSION_COOKIE } from '@moelian/contracts/user';
import type { DbClient } from '@moelian/db';
import { AccountStatus } from '@moelian/db';

import { configureApiApp } from '../../src/app.module.ts';
import { assertIsolatedTestDb, resetApiTestDatabase } from '../helpers/test-db.ts';

const TEST_DB_URL = process.env.API_TEST_DATABASE_URL?.trim();
const TEST_JWT_SECRET = 'integration-test-jwt-secret-at-least-32-characters';
const REFRESH_COOKIE_PATTERN = /moelian_refresh=([^;]+)/;
const USER_SESSION_COOKIE_PATTERN = new RegExp(`${USER_SESSION_COOKIE}=([^;]+)`);
const MAIN_ORIGIN = 'http://localhost:3000';

const extractCookie = (
  headers: { 'set-cookie'?: string | number | Array<string> },
  pattern: RegExp,
) => {
  const raw = headers['set-cookie'];
  const headerStr = Array.isArray(raw) ? raw.join('; ') : typeof raw === 'string' ? raw : '';
  const match = pattern.exec(headerStr);
  return { raw: headerStr, token: match?.[1] };
};

const extractRefreshCookie = (headers: { 'set-cookie'?: string | number | Array<string> }) =>
  extractCookie(headers, REFRESH_COOKIE_PATTERN);

describe.runIf(Boolean(TEST_DB_URL))(
  'PostgreSQL 17 集成测试：Auth 刷新轮换与管理员联动吊销',
  () => {
    let app: NestNodeApplication;
    let db: DbClient;

    beforeAll(async () => {
      const dbUrl = TEST_DB_URL ?? '';
      assertIsolatedTestDb(dbUrl);

      const moduleRef = await Test.createTestingModule({
        imports: [
          AppConfigModule.forRoot({
            env: {
              NODE_ENV: 'test',
              DATABASE_URL: dbUrl,
              JWT_SECRET: TEST_JWT_SECRET,
              COS_URL: 'https://cdn.example.com',
            },
          }),
          ObservabilityModule,
          ErrorsModule,
          DbModule,
          MailModule,
          StorageModule,
          AppOrpcModule,
          SecurityModule,
          SessionsModule,
          VerificationModule,
          UsersModule,
          UserAuthModule,
          AdminsModule,
          AuthModule,
        ],
      }).compile();

      const adapter = new NodeAdapter({ trustProxy: 'loopback' });
      app = moduleRef.createNestApplication<NestNodeApplication>(adapter, { bodyParser: false });
      configureApiApp(app, app.get(AppConfigService));
      await app.init();
      db = app.get<DbClient>(DB_CLIENT);
    });

    beforeEach(async () => {
      await resetApiTestDatabase(db);
    });

    afterAll(async () => {
      await app.close();
    });

    it('登录 → 刷新轮换 → 旧令牌重放触发整 family 链吊销', async () => {
      const passwordHash = await bcrypt.hash('Pass1234', 4);
      await db.admin.create({
        data: {
          username: 'editor_alpha',
          nickname: '编辑甲',
          password: passwordHash,
          status: AccountStatus.Active,
        },
      });

      const loginRes = await app.inject({
        method: 'POST',
        url: '/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ username: 'editor_alpha', password: 'Pass1234' }),
      });
      expect(loginRes.statusCode).toBe(200);
      const loginBody = loginRes.json<{ accessToken: string; admin: { username: string } }>();
      expect(loginBody.admin.username).toBe('editor_alpha');
      const firstCookie = extractRefreshCookie(loginRes.headers);
      expect(firstCookie.token).toBeTruthy();
      expect(firstCookie.raw).toContain('HttpOnly');
      expect(firstCookie.raw).toContain('Path=/auth');

      const meRes = await app.inject({
        method: 'GET',
        url: '/auth/me',
        headers: { authorization: `Bearer ${loginBody.accessToken}` },
      });
      expect(meRes.statusCode).toBe(200);
      expect(meRes.json()).toMatchObject({
        username: 'editor_alpha',
        avatarUrl: null,
      });

      const refreshRes = await app.inject({
        method: 'POST',
        url: '/auth/refresh',
        headers: { cookie: `moelian_refresh=${firstCookie.token}` },
      });
      expect(refreshRes.statusCode).toBe(200);
      const secondCookie = extractRefreshCookie(refreshRes.headers);
      expect(secondCookie.token).toBeTruthy();
      expect(secondCookie.token).not.toBe(firstCookie.token);

      const replayRes = await app.inject({
        method: 'POST',
        url: '/auth/refresh',
        headers: { cookie: `moelian_refresh=${firstCookie.token}` },
      });
      expect(replayRes.statusCode).toBe(401);

      const poisonedNextRes = await app.inject({
        method: 'POST',
        url: '/auth/refresh',
        headers: { cookie: `moelian_refresh=${secondCookie.token}` },
      });
      expect(poisonedNextRes.statusCode).toBe(401);
    });

    it('停用管理员立即失效其刷新会话、改密校验当前密码并保留当前设备会话、执行自保护', async () => {
      const adminHash = await bcrypt.hash('AdminPass1', 4);
      const editorHash = await bcrypt.hash('EditorPass1', 4);
      const adminOne = await db.admin.create({
        data: {
          username: 'admin',
          nickname: '管理员一',
          password: adminHash,
          status: AccountStatus.Active,
        },
      });
      const adminTwo = await db.admin.create({
        data: {
          username: 'editor_beta',
          nickname: '编辑乙',
          password: editorHash,
          status: AccountStatus.Active,
        },
      });

      const adminLogin = await app.inject({
        method: 'POST',
        url: '/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ username: 'admin', password: 'AdminPass1' }),
      });
      const adminToken = adminLogin.json<{ accessToken: string }>().accessToken;

      const disableSelfRes = await app.inject({
        method: 'PATCH',
        url: `/admin/admins/${adminOne.id}/status`,
        headers: {
          authorization: `Bearer ${adminToken}`,
          'content-type': 'application/json',
        },
        payload: JSON.stringify({ status: AccountStatus.Disabled }),
      });
      expect(disableSelfRes.statusCode).toBe(403);

      const loginA = await app.inject({
        method: 'POST',
        url: '/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ username: 'editor_beta', password: 'EditorPass1' }),
      });
      const loginB = await app.inject({
        method: 'POST',
        url: '/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ username: 'editor_beta', password: 'EditorPass1' }),
      });
      const tokenA = loginA.json<{ accessToken: string }>().accessToken;
      const cookieA = extractRefreshCookie(loginA.headers).token;
      const cookieB = extractRefreshCookie(loginB.headers).token;

      const wrongPwdRes = await app.inject({
        method: 'PATCH',
        url: '/auth/password',
        headers: {
          authorization: `Bearer ${tokenA}`,
          cookie: `moelian_refresh=${cookieA}`,
          'content-type': 'application/json',
        },
        payload: JSON.stringify({
          currentPassword: 'WrongPassword1',
          newPassword: 'UpdatedPass2',
        }),
      });
      expect(wrongPwdRes.statusCode).toBe(400);
      expect(wrongPwdRes.json()).toMatchObject({ code: 'CURRENT_PASSWORD_INVALID' });

      const changePwdRes = await app.inject({
        method: 'PATCH',
        url: '/auth/password',
        headers: {
          authorization: `Bearer ${tokenA}`,
          cookie: `moelian_refresh=${cookieA}`,
          'content-type': 'application/json',
        },
        payload: JSON.stringify({
          currentPassword: 'EditorPass1',
          newPassword: 'UpdatedPass2',
        }),
      });
      expect(changePwdRes.statusCode).toBe(204);
      expect(changePwdRes.body).toBe('');

      const refreshB = await app.inject({
        method: 'POST',
        url: '/auth/refresh',
        headers: { cookie: `moelian_refresh=${cookieB}` },
      });
      expect(refreshB.statusCode).toBe(401);

      const refreshA = await app.inject({
        method: 'POST',
        url: '/auth/refresh',
        headers: { cookie: `moelian_refresh=${cookieA}` },
      });
      expect(refreshA.statusCode).toBe(200);
      const rotatedCookieA = extractRefreshCookie(refreshA.headers).token;

      const disableEditorRes = await app.inject({
        method: 'PATCH',
        url: `/admin/admins/${adminTwo.id}/status`,
        headers: {
          authorization: `Bearer ${adminToken}`,
          'content-type': 'application/json',
        },
        payload: JSON.stringify({ status: AccountStatus.Disabled }),
      });
      expect(disableEditorRes.statusCode).toBe(204);

      const refreshAfterDisable = await app.inject({
        method: 'POST',
        url: '/auth/refresh',
        headers: { cookie: `moelian_refresh=${rotatedCookieA}` },
      });
      expect(refreshAfterDisable.statusCode).toBe(401);

      const listRes = await app.inject({
        method: 'GET',
        url: '/admin/admins?page=1&limit=10',
        headers: { authorization: `Bearer ${adminToken}` },
      });
      expect(listRes.statusCode).toBe(200);
      expect(listRes.json<{ total: number }>().total).toBe(2);

      const createRes = await app.inject({
        method: 'POST',
        url: '/admin/admins',
        headers: {
          authorization: `Bearer ${adminToken}`,
          'content-type': 'application/json',
        },
        payload: JSON.stringify({ username: 'editor_gamma', nickname: '编辑丙' }),
      });
      expect(createRes.statusCode).toBe(201);
      expect(createRes.json<{ password: string }>().password).toHaveLength(12);

      const dupCreateRes = await app.inject({
        method: 'POST',
        url: '/admin/admins',
        headers: {
          authorization: `Bearer ${adminToken}`,
          'content-type': 'application/json',
        },
        payload: JSON.stringify({ username: 'editor_gamma' }),
      });
      expect(dupCreateRes.statusCode).toBe(409);
    });

    it('读者单 Cookie 会话登录、改昵称与验密注销在真实 PG 17 上全链路生效', async () => {
      const passwordHash = await bcrypt.hash('ReaderPass1', 4);
      await db.user.create({
        data: {
          username: 'pg_reader',
          nickname: 'pg_reader',
          email: 'pg-reader@example.com',
          password_hash: passwordHash,
          status: AccountStatus.Active,
          email_verified_at: new Date(),
        },
      });

      const loginRes = await app.inject({
        method: 'POST',
        url: '/user/auth/login',
        headers: { 'content-type': 'application/json', origin: MAIN_ORIGIN },
        payload: JSON.stringify({ account: 'pg_reader', password: 'ReaderPass1' }),
      });
      expect(loginRes.statusCode).toBe(200);
      const userCookie = extractCookie(loginRes.headers, USER_SESSION_COOKIE_PATTERN);
      expect(userCookie.token).toBeTruthy();
      expect(userCookie.raw).toContain('Path=/user');

      const patchRes = await app.inject({
        method: 'PATCH',
        url: '/user/me',
        headers: {
          'content-type': 'application/json',
          origin: MAIN_ORIGIN,
          cookie: `${USER_SESSION_COOKIE}=${userCookie.token}`,
        },
        payload: JSON.stringify({ nickname: '真实库读者' }),
      });
      expect(patchRes.statusCode).toBe(200);
      expect(patchRes.json()).toMatchObject({ nickname: '真实库读者' });

      const deleteRes = await app.inject({
        method: 'POST',
        url: '/user/me/delete',
        headers: {
          'content-type': 'application/json',
          origin: MAIN_ORIGIN,
          cookie: `${USER_SESSION_COOKIE}=${userCookie.token}`,
        },
        payload: JSON.stringify({ currentPassword: 'ReaderPass1' }),
      });
      expect(deleteRes.statusCode).toBe(204);

      const afterDeleteSession = await app.inject({
        method: 'GET',
        url: '/user/auth/session',
        headers: { cookie: `${USER_SESSION_COOKIE}=${userCookie.token}` },
      });
      expect(afterDeleteSession.statusCode).toBe(200);
      expect(afterDeleteSession.json()).toBeNull();
    });
  },
);
