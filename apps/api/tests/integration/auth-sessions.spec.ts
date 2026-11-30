import { NodeAdapter } from '@nestjs/platform-node';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import bcrypt from 'bcrypt';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { DbClient } from '@moelian/db';
import { Role, Status } from '@moelian/db';

import { configureApiApp } from '../../src/app.module.ts';
import { AppConfigModule, AppConfigService } from '../../src/infra/config/app-config.module.ts';
import { CosModule } from '../../src/infra/cos/cos.module.ts';
import { DbModule } from '../../src/infra/db/db.module.ts';
import { DB_CLIENT } from '../../src/infra/db/db.tokens.ts';
import { ObservabilityModule } from '../../src/infra/observability/observability.module.ts';
import { AppOrpcModule } from '../../src/infra/orpc/orpc.module.ts';
import { SecurityModule } from '../../src/infra/security/security.module.ts';
import { AuthModule } from '../../src/modules/auth/auth.module.ts';
import { UsersModule } from '../../src/modules/users/users.module.ts';

const TEST_DB_URL = process.env.API_TEST_DATABASE_URL?.trim();
const ALLOWED_TEST_DB_NAME = 'moelian_api_test';
const TEST_JWT_SECRET = 'integration-test-jwt-secret-at-least-32-characters';
const REFRESH_COOKIE_PATTERN = /moelian_refresh=([^;]+)/;

const assertIsolatedTestDb = (connectionString: string): void => {
  const parsed = new URL(connectionString);
  const dbName = parsed.pathname.startsWith('/') ? parsed.pathname.slice(1) : parsed.pathname;
  if (dbName !== ALLOWED_TEST_DB_NAME) {
    throw new Error(
      `拒绝连接非隔离测试库 ${dbName}，API_TEST_DATABASE_URL 必须指向 ${ALLOWED_TEST_DB_NAME}`,
    );
  }
};

const extractRefreshCookie = (headers: {
  readonly 'set-cookie'?: string | number | ReadonlyArray<string>;
}) => {
  const raw = headers['set-cookie'];
  const headerStr = Array.isArray(raw) ? raw.join('; ') : typeof raw === 'string' ? raw : '';
  const match = REFRESH_COOKIE_PATTERN.exec(headerStr);
  return { raw: headerStr, token: match?.[1] };
};

describe.runIf(Boolean(TEST_DB_URL))('PostgreSQL 17 集成测试：Auth 刷新轮换与用户联动吊销', () => {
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
        DbModule,
        CosModule,
        AppOrpcModule,
        SecurityModule,
        UsersModule,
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
    await db.uploadBatchChapter.deleteMany();
    await db.uploadBatch.deleteMany();
    await db.chapter.deleteMany();
    await db.work.deleteMany();
    await db.resource.deleteMany();
    await db.refreshSession.deleteMany();
    await db.user.deleteMany();
  });

  afterAll(async () => {
    await app.close();
  });

  it('登录 → 刷新轮换 → 旧令牌重放触发整 family 链吊销', async () => {
    const passwordHash = await bcrypt.hash('Pass1234', 4);
    await db.user.create({
      data: {
        username: 'editor_alpha',
        nickname: '编辑甲',
        password: passwordHash,
        role: Role.Normal,
        status: Status.Enable,
      },
    });

    const loginRes = await app.inject({
      method: 'POST',
      url: '/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ username: 'editor_alpha', password: 'Pass1234' }),
    });
    expect(loginRes.statusCode).toBe(200);
    const loginBody = loginRes.json<{ accessToken: string; user: { username: string } }>();
    expect(loginBody.user.username).toBe('editor_alpha');
    const firstCookie = extractRefreshCookie(loginRes.headers);
    expect(firstCookie.token).toBeTruthy();
    expect(firstCookie.raw).toContain('HttpOnly');
    expect(firstCookie.raw).toContain('Path=/auth');

    // 使用 Access Token 访问 /auth/me
    const meRes = await app.inject({
      method: 'GET',
      url: '/auth/me',
      headers: { authorization: `Bearer ${loginBody.accessToken}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json()).toMatchObject({
      username: 'editor_alpha',
      avatarUrl: 'https://cdn.example.com/Default/Avatar',
    });

    // 正常轮换：换发新刷新令牌
    const refreshRes = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      headers: { cookie: `moelian_refresh=${firstCookie.token}` },
    });
    expect(refreshRes.statusCode).toBe(200);
    const secondCookie = extractRefreshCookie(refreshRes.headers);
    expect(secondCookie.token).toBeTruthy();
    expect(secondCookie.token).not.toBe(firstCookie.token);

    // 重放已被轮换的 firstCookie -> 必须返回 401 且吊销整条 family（连带作废 secondCookie）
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

  it('禁用用户立即失效其刷新会话、改密踢出其他设备会话并保护 admin 账号', async () => {
    const adminHash = await bcrypt.hash('AdminPass1', 4);
    const editorHash = await bcrypt.hash('EditorPass1', 4);
    const adminUser = await db.user.create({
      data: {
        username: 'admin',
        nickname: '超级管理员',
        password: adminHash,
        role: Role.SuperAdmin,
        status: Status.Enable,
      },
    });
    const editorUser = await db.user.create({
      data: {
        username: 'editor_beta',
        nickname: '编辑乙',
        password: editorHash,
        role: Role.Normal,
        status: Status.Enable,
      },
    });

    // 管理员登录获取 Bearer Token
    const adminLogin = await app.inject({
      method: 'POST',
      url: '/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ username: 'admin', password: 'AdminPass1' }),
    });
    const adminToken = adminLogin.json<{ accessToken: string }>().accessToken;

    // 保护内置 admin 账号：禁止禁用与改密
    const disableAdminRes = await app.inject({
      method: 'PATCH',
      url: `/admin/users/${adminUser.id}/status`,
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ status: Status.Disable }),
    });
    expect(disableAdminRes.statusCode).toBe(403);

    const adminChangePwdRes = await app.inject({
      method: 'PATCH',
      url: '/auth/password',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ newPassword: 'NewAdminPass2' }),
    });
    expect(adminChangePwdRes.statusCode).toBe(403);

    // editor_beta 在设备 A 和设备 B 登录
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

    // 设备 A 修改密码 -> 返回 204，保留设备 A，踢出设备 B
    const changePwdRes = await app.inject({
      method: 'PATCH',
      url: '/auth/password',
      headers: {
        authorization: `Bearer ${tokenA}`,
        cookie: `moelian_refresh=${cookieA}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ newPassword: 'UpdatedPass2' }),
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

    // 管理员禁用 editor_beta -> 其活跃刷新令牌立即失效
    const disableEditorRes = await app.inject({
      method: 'PATCH',
      url: `/admin/users/${editorUser.id}/status`,
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ status: Status.Disable }),
    });
    expect(disableEditorRes.statusCode).toBe(204);

    const refreshAfterDisable = await app.inject({
      method: 'POST',
      url: '/auth/refresh',
      headers: { cookie: `moelian_refresh=${rotatedCookieA}` },
    });
    expect(refreshAfterDisable.statusCode).toBe(401);

    // 后台用户列表与创建用户验证
    const listRes = await app.inject({
      method: 'GET',
      url: '/admin/users?page=1&limit=10',
      headers: { authorization: `Bearer ${adminToken}` },
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json<{ total: number }>().total).toBe(2);

    const createRes = await app.inject({
      method: 'POST',
      url: '/admin/users',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ username: 'editor_gamma', role: Role.Normal }),
    });
    expect(createRes.statusCode).toBe(201);
    expect(createRes.json<{ password: string }>().password).toHaveLength(6);

    const dupCreateRes = await app.inject({
      method: 'POST',
      url: '/admin/users',
      headers: {
        authorization: `Bearer ${adminToken}`,
        'content-type': 'application/json',
      },
      payload: JSON.stringify({ username: 'editor_gamma', role: Role.Normal }),
    });
    expect(dupCreateRes.statusCode).toBe(409);
  });
});
