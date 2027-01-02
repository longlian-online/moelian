import type { NestNodeApplication } from '@nestjs/platform-node';
import { NodeAdapter } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import bcrypt from 'bcrypt';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppConfigModule } from '#infra/config/app-config.module.ts';
import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DbModule } from '#infra/db/db.module.ts';
import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { ErrorsModule } from '#infra/errors/errors.module.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { ObservabilityModule } from '#infra/observability/observability.module.ts';
import { AppOrpcModule } from '#infra/orpc/orpc.module.ts';
import { SecurityModule } from '#infra/security/security.module.ts';
import { StorageModule } from '#infra/storage/storage.module.ts';
import { AdminsMapper } from '#modules/admins/admins.mapper.ts';
import { AdminsModule } from '#modules/admins/admins.module.ts';
import { AdminsService } from '#modules/admins/admins.service.ts';
import { AuthMapper } from '#modules/auth/auth.mapper.ts';
import { AuthModule } from '#modules/auth/auth.module.ts';
import { AuthService } from '#modules/auth/auth.service.ts';
import { TokenService } from '#modules/auth/token.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { SessionsService } from '#modules/sessions/sessions.service.ts';
import { AccountStatus, ResourceStatus, ResourceType } from '@moelian/contracts/common';

import { configureApiApp } from '../../../src/app.module.ts';
import { createFakeOrchestrator, createFakeStorage } from '../../helpers/fake-storage.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';

const TEST_JWT_SECRET = 'auth-unit-test-jwt-secret-at-least-32-characters';

const readSetCookie = (headers: Record<string, unknown>): string => {
  const raw = headers['set-cookie'];
  return Array.isArray(raw) ? raw.join('; ') : typeof raw === 'string' ? raw : '';
};

describe('AuthService', () => {
  let testDb: PgliteTestDb;
  let service: AuthService;
  let loggerWarn: ReturnType<typeof vi.fn<() => void>>;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    const config = {
      auth: { jwtSecret: TEST_JWT_SECRET },
    } as unknown as AppConfigService;
    const storage = createFakeStorage();
    const orchestrator = createFakeOrchestrator();
    const resourceUrlService = new ResourceUrlService(storage);
    const sessionsService = new SessionsService(testDb.db);

    loggerWarn = vi.fn<() => void>();
    const logger = {
      warn: loggerWarn,
      info: vi.fn<() => void>(),
      error: vi.fn<() => void>(),
    } as unknown as AppLoggerService;

    const resourcesService = new ResourcesService(
      testDb.db,
      storage,
      orchestrator,
      logger,
      resourceUrlService,
    );
    const adminsService = new AdminsService(
      testDb.db,
      sessionsService,
      resourcesService,
      new AdminsMapper(resourceUrlService),
    );
    service = new AuthService(
      testDb.db,
      sessionsService,
      adminsService,
      new TokenService(config),
      new AuthMapper(resourceUrlService),
      logger,
    );
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
    loggerWarn.mockReset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  const seedAdmin = async (overrides?: {
    username?: string;
    password?: string;
    status?: AccountStatus;
  }) =>
    testDb.db.orm.public.Admin.create({
      username: overrides?.username ?? 'editor_one',
      nickname: '编辑一号',
      password: bcrypt.hashSync(overrides?.password ?? 'Password123', 4),
      status: overrides?.status ?? AccountStatus.Active,
    });

  it('登录校验账号密码与禁用状态，成功时写入 AdminRefreshSession 并签发 JWT', async () => {
    const admin = await seedAdmin();

    const issued = await service.login(
      { username: 'editor_one', password: 'Password123' },
      { ip_address: '127.0.0.1' },
    );
    expect(issued.response.accessToken.split('.')).toHaveLength(3);
    expect(issued.response.admin).toEqual({
      id: admin.id,
      username: 'editor_one',
      nickname: '编辑一号',
      avatarUrl: null,
    });
    expect(issued.refreshToken.length).toBeGreaterThan(20);
    expect(
      (
        await testDb.db.orm.public.AdminRefreshSession.where({ admin_id: admin.id }).aggregate(
          (a) => ({ count: a.count() }),
        )
      ).count,
    ).toBe(1);

    await expect(
      service.login({ username: 'editor_one', password: 'WrongPassword1' }, {}),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS', status: 401 });

    await testDb.db.orm.public.Admin.where({ id: admin.id }).updateFirst({
      status: AccountStatus.Disabled,
    });
    await expect(
      service.login({ username: 'editor_one', password: 'Password123' }, {}),
    ).rejects.toMatchObject({ code: 'ADMIN_DISABLED', status: 403 });
  });

  it('刷新令牌轮换后重放旧令牌触发整条 family 链吊销', async () => {
    const admin = await seedAdmin();
    const loginRes = await service.login({ username: 'editor_one', password: 'Password123' }, {});

    const rotated = await service.refresh(loginRes.refreshToken, {});
    expect(rotated.refreshToken).not.toBe(loginRes.refreshToken);

    await expect(service.refresh(loginRes.refreshToken, {})).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      status: 401,
    });
    expect(loggerWarn).toHaveBeenCalledTimes(1);

    const { count: activeCount } = await testDb.db.orm.public.AdminRefreshSession.where({
      admin_id: admin.id,
      revoked_at: null,
    }).aggregate((a) => ({ count: a.count() }));
    expect(activeCount).toBe(0);
    await expect(service.refresh(rotated.refreshToken, {})).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      status: 401,
    });
  });

  it('刷新令牌在管理员被禁用时吊销整链并抛出 ADMIN_DISABLED', async () => {
    const admin = await seedAdmin();
    const loginRes = await service.login({ username: 'editor_one', password: 'Password123' }, {});

    await testDb.db.orm.public.Admin.where({ id: admin.id }).updateFirst({
      status: AccountStatus.Disabled,
    });
    await expect(service.refresh(loginRes.refreshToken, {})).rejects.toMatchObject({
      code: 'ADMIN_DISABLED',
      status: 403,
    });
    await expect(service.me(admin.id)).rejects.toMatchObject({
      code: 'ADMIN_DISABLED',
      status: 403,
    });
    await expect(service.updateProfile(admin.id, { nickname: '被禁改名' })).rejects.toMatchObject({
      code: 'ADMIN_DISABLED',
      status: 403,
    });

    const { count: activeCount } = await testDb.db.orm.public.AdminRefreshSession.where({
      admin_id: admin.id,
      revoked_at: null,
    }).aggregate((a) => ({ count: a.count() }));
    expect(activeCount).toBe(0);
  });

  it('updateProfile 更新当前管理员昵称与头像并返回最新 AuthAdmin', async () => {
    const admin = await seedAdmin();
    const avatar = await testDb.db.orm.public.Resource.create({
      type: ResourceType.Avatar,
      key: 'Avatar/self.webp',
      size: 256n,
      status: ResourceStatus.Pending,
    });

    const updated = await service.updateProfile(admin.id, {
      nickname: '我的新昵称',
      avatarId: avatar.id,
    });
    expect(updated).toEqual({
      id: admin.id,
      username: 'editor_one',
      nickname: '我的新昵称',
      avatarUrl: 'https://cdn.example.com/Avatar/self.webp',
    });
  });

  it('改密校验 currentPassword（错误返 400 CURRENT_PASSWORD_INVALID）并保活当前会话', async () => {
    const admin = await seedAdmin({ username: 'admin' });
    const deviceA = await service.login({ username: 'admin', password: 'Password123' }, {});
    const deviceB = await service.login({ username: 'admin', password: 'Password123' }, {});

    await expect(
      service.changePassword(
        admin.id,
        { currentPassword: 'WrongPassword1', newPassword: 'NewPass123' },
        deviceA.refreshToken,
      ),
    ).rejects.toMatchObject({ code: 'CURRENT_PASSWORD_INVALID', status: 400 });

    await service.changePassword(
      admin.id,
      { currentPassword: 'Password123', newPassword: 'NewPass123' },
      deviceA.refreshToken,
    );

    await expect(service.refresh(deviceB.refreshToken, {})).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      status: 401,
    });
    await expect(service.refresh(deviceA.refreshToken, {})).resolves.toMatchObject({
      response: { admin: { username: 'admin' } },
    });
    await expect(
      service.login({ username: 'admin', password: 'NewPass123' }, {}),
    ).resolves.toMatchObject({
      response: { admin: { username: 'admin' } },
    });
  });

  it('登出对空令牌幂等，对有效刷新令牌吊销会话并阻止继续刷新', async () => {
    await seedAdmin();
    await expect(service.logout(undefined)).resolves.toBeUndefined();

    const loginRes = await service.login({ username: 'editor_one', password: 'Password123' }, {});
    await expect(service.logout(loginRes.refreshToken)).resolves.toBeUndefined();
    await expect(service.logout(loginRes.refreshToken)).resolves.toBeUndefined();
    await expect(service.refresh(loginRes.refreshToken, {})).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      status: 401,
    });
  });

  it('AUTH_COOKIE_SECURE=auto 在受信 HTTPS 反代下发 Secure Cookie，普通 HTTP 下不下发且 logout 属性一致', async () => {
    await seedAdmin({ username: 'cookie_admin', password: 'Password123' });

    const moduleRef = await Test.createTestingModule({
      imports: [
        AppConfigModule.forRoot({
          env: {
            NODE_ENV: 'development',
            DATABASE_URL: 'postgresql://moelian:moelian@127.0.0.1:5432/moelian_api_test',
            JWT_SECRET: TEST_JWT_SECRET,
            AUTH_COOKIE_SECURE: 'auto',
            API_TRUST_PROXY: 'loopback',
          },
        }),
        ObservabilityModule,
        ErrorsModule,
        DbModule,
        StorageModule,
        AppOrpcModule,
        SecurityModule,
        AdminsModule,
        AuthModule,
      ],
    })
      .overrideProvider(DB_CLIENT)
      .useValue(testDb.db)
      .compile();

    const adapter = new NodeAdapter({ trustProxy: 'loopback' });
    const app = moduleRef.createNestApplication<NestNodeApplication>(adapter, {
      bodyParser: false,
    });
    configureApiApp(app, app.get(AppConfigService));
    await app.init();

    try {
      const httpLogin = await app.inject({
        method: 'POST',
        url: '/auth/login',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ username: 'cookie_admin', password: 'Password123' }),
      });
      expect(httpLogin.statusCode).toBe(200);
      const httpCookie = readSetCookie(httpLogin.headers);
      expect(httpCookie).toContain('HttpOnly');
      expect(httpCookie).toContain('SameSite=Lax');
      expect(httpCookie).toContain('Path=/auth');
      expect(httpCookie).not.toContain('Secure');

      const httpsLogin = await app.inject({
        method: 'POST',
        url: '/auth/login',
        headers: {
          'content-type': 'application/json',
          'x-forwarded-proto': 'https',
        },
        payload: JSON.stringify({ username: 'cookie_admin', password: 'Password123' }),
      });
      expect(httpsLogin.statusCode).toBe(200);
      const httpsCookie = readSetCookie(httpsLogin.headers);
      expect(httpsCookie).toContain('Secure');
      expect(httpsCookie).toContain('HttpOnly');
      expect(httpsCookie).toContain('SameSite=Lax');
      expect(httpsCookie).toContain('Path=/auth');

      const httpsLogout = await app.inject({
        method: 'POST',
        url: '/auth/logout',
        headers: {
          'x-forwarded-proto': 'https',
        },
      });
      expect(httpsLogout.statusCode).toBe(204);
      expect(readSetCookie(httpsLogout.headers)).toContain('Secure');

      const untrustedOriginLogin = await app.inject({
        method: 'POST',
        url: '/auth/login',
        headers: {
          'content-type': 'application/json',
          origin: 'http://localhost:3000',
        },
        payload: JSON.stringify({ username: 'cookie_admin', password: 'Password123' }),
      });
      expect(untrustedOriginLogin.statusCode).toBe(403);

      const untrustedOriginRefresh = await app.inject({
        method: 'POST',
        url: '/auth/refresh',
        headers: {
          origin: 'http://localhost:3000',
        },
      });
      expect(untrustedOriginRefresh.statusCode).toBe(403);
      expect(readSetCookie(untrustedOriginRefresh.headers)).toBe('');

      const trustedOriginLogin = await app.inject({
        method: 'POST',
        url: '/auth/login',
        headers: {
          'content-type': 'application/json',
          origin: 'http://localhost:5173',
        },
        payload: JSON.stringify({ username: 'cookie_admin', password: 'Password123' }),
      });
      expect(trustedOriginLogin.statusCode).toBe(200);
      expect(trustedOriginLogin.headers['access-control-allow-origin']).toBe(
        'http://localhost:5173',
      );
      expect(trustedOriginLogin.headers['access-control-allow-credentials']).toBe('true');
    } finally {
      await app.close();
    }
  });
});
