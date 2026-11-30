import { Controller, Cookies, Get, Injectable, Res } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { NodeAdapter } from '@nestjs/platform-node';
import type { NestNodeApplication, NodeResponse } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { Throttle } from '@nestjs/throttler';
import { Implement } from '@orpc/nest';
import { implement } from '@orpc/server';
import { SignJWT } from 'jose';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { adminContract } from '@moelian/contracts/admin';
import { authContract } from '@moelian/contracts/auth';
import { Role } from '@moelian/contracts/common';

import { configureApiApp } from '../../src/app.module.ts';
import { AppConfigModule, AppConfigService } from '../../src/infra/config/app-config.module.ts';
import { DbModule } from '../../src/infra/db/db.module.ts';
import { DB_CLIENT } from '../../src/infra/db/db.tokens.ts';
import { DocsModule } from '../../src/infra/docs/docs.module.ts';
import { HealthModule } from '../../src/infra/health/health.module.ts';
import { ObservabilityModule } from '../../src/infra/observability/observability.module.ts';
import { AppDomainError } from '../../src/infra/orpc/domain-error.ts';
import { AppOrpcModule } from '../../src/infra/orpc/orpc.module.ts';
import {
  CurrentUser,
  Public,
  RequireSuperAdmin,
} from '../../src/infra/security/auth.decorators.ts';
import type { AuthUser } from '../../src/infra/security/auth.decorators.ts';
import { BOUNDED_JSON_ROUTES } from '../../src/infra/security/bounded-json.middleware.ts';
import { SecurityModule } from '../../src/infra/security/security.module.ts';

const TEST_JWT_SECRET = 'smoke-test-jwt-secret-at-least-32-characters-long';

@Injectable()
class SmokeHelperService {
  buildLoginResult(username: string, cookieValue: string | undefined) {
    return {
      accessToken: `token-for-${username}:${cookieValue ?? 'none'}`,
      user: {
        id: 1,
        username,
        nickname: '测试管理员',
        role: Role.SuperAdmin,
        avatarUrl: 'https://cdn.example.com/avatar.png',
      },
    };
  }
}

@Controller()
class SmokeController {
  constructor(
    private readonly helper: SmokeHelperService,
    private readonly httpAdapterHost: HttpAdapterHost,
  ) {}

  @Public()
  @Implement(authContract.login)
  login(
    @Cookies('moelian_refresh') existingCookie: string | undefined,
    @Res({ passthrough: true }) res: NodeResponse,
  ) {
    return implement(authContract.login).handler(({ input }) => {
      if (input.body.username === 'bad_cred') {
        throw new AppDomainError('INVALID_CREDENTIALS');
      }
      if (input.body.username === 'disabled_user') {
        throw new AppDomainError('USER_DISABLED');
      }
      this.httpAdapterHost.httpAdapter.setCookie(res, 'moelian_refresh', 'fresh-token-123', {
        httpOnly: true,
        sameSite: 'lax',
        path: '/auth',
        maxAge: 604_800,
      });
      return this.helper.buildLoginResult(input.body.username, existingCookie);
    });
  }

  @Public()
  @Implement(adminContract.works.create)
  createWork() {
    return implement(adminContract.works.create).handler(({ input }) => {
      if (input.body.title === 'DUPLICATE') {
        throw new AppDomainError('WORK_TITLE_CONFLICT');
      }
      return { id: 101, bizNo: '0195a000-0000-7000-8000-000000000001' };
    });
  }

  @Get('smoke/protected')
  protectedRoute(@CurrentUser() user: AuthUser) {
    return { user };
  }

  @Get('smoke/super-admin')
  @RequireSuperAdmin()
  superAdminRoute(@CurrentUser() user: AuthUser) {
    return { user };
  }

  @Public()
  @Throttle({ default: { limit: 2, ttl: 60_000 } })
  @Get('smoke/throttled')
  throttledRoute() {
    return { ok: true };
  }
}

const signTestToken = async (user: AuthUser): Promise<string> =>
  new SignJWT({ username: user.username, role: user.role })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(String(user.id))
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(new TextEncoder().encode(TEST_JWT_SECRET));

describe('Slice 1 foundation smoke (platform-node + oRPC + Oxc DI + Scalar + Security)', () => {
  let app: NestNodeApplication | undefined;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = undefined;
    }
  });

  const createTestApp = async (options?: { docsEnabled?: boolean; dbHealthy?: boolean }) => {
    const queryRaw =
      options?.dbHealthy === false
        ? vi
            .fn<() => Promise<Array<Record<string, number>>>>()
            .mockRejectedValue(new Error('db down'))
        : vi
            .fn<() => Promise<Array<Record<string, number>>>>()
            .mockResolvedValue([{ '?column?': 1 }]);

    const moduleRef = await Test.createTestingModule({
      imports: [
        AppConfigModule.forRoot({
          env: {
            NODE_ENV: 'test',
            DATABASE_URL: 'postgresql://smoke:smoke@127.0.0.1:5432/moelian_api_test',
            JWT_SECRET: TEST_JWT_SECRET,
            DOCS_ENABLED: options?.docsEnabled ? 'true' : 'false',
          },
        }),
        ObservabilityModule,
        DbModule,
        AppOrpcModule,
        SecurityModule,
        DocsModule,
        HealthModule,
      ],
      controllers: [SmokeController],
      providers: [SmokeHelperService],
    })
      .overrideProvider(DB_CLIENT)
      .useValue({ $queryRaw: queryRaw, $disconnect: vi.fn<() => Promise<void>>() })
      .overrideProvider(BOUNDED_JSON_ROUTES)
      .useValue([{ path: '/auth/login', method: 'POST', maxBytes: 96 }])
      .compile();

    const adapter = new NodeAdapter({ trustProxy: 'loopback' });
    const instance = moduleRef.createNestApplication<NestNodeApplication>(adapter, {
      bodyParser: false,
    });
    configureApiApp(instance, instance.get(AppConfigService));
    await instance.init();
    app = instance;
    return instance;
  };

  it('验证 @orpc/nest + ERROR_STATUS_MAP、Cookie 读写、413/415 流式上限与 X-Request-Id', async () => {
    const instance = await createTestApp();

    // 1. 合法 JSON 经过 BoundedJsonMiddleware 后由 @Implement + DI Helper + Cookie 读写正常处理
    const okRes = await instance.inject({
      method: 'POST',
      url: '/auth/login',
      headers: {
        'content-type': 'application/json',
        cookie: 'moelian_refresh=old-cookie-val',
        'x-request-id': 'forged-client-id',
      },
      payload: JSON.stringify({ username: 'editor', password: 'pw' }),
    });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json()).toMatchObject({
      accessToken: 'token-for-editor:old-cookie-val',
      user: { username: 'editor', nickname: '测试管理员' },
    });
    expect(okRes.headers['x-request-id']).toBeTruthy();
    expect(okRes.headers['x-request-id']).not.toBe('forged-client-id');
    const setCookieHeader = okRes.headers['set-cookie'];
    const joinedCookie = Array.isArray(setCookieHeader)
      ? setCookieHeader.join('; ')
      : (setCookieHeader ?? '');
    expect(joinedCookie).toContain('moelian_refresh=fresh-token-123');
    expect(joinedCookie).toContain('HttpOnly');
    expect(joinedCookie).toContain('Path=/auth');
    expect(joinedCookie).toContain('SameSite=Lax');

    // 2. ERROR_STATUS_MAP 精准映射领域错误（401 / 403 / 409），绝不退化为 500
    const invalidCredRes = await instance.inject({
      method: 'POST',
      url: '/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ username: 'bad_cred', password: 'pw' }),
    });
    expect(invalidCredRes.statusCode).toBe(401);
    expect(invalidCredRes.json()).toMatchObject({ code: 'INVALID_CREDENTIALS' });

    const disabledRes = await instance.inject({
      method: 'POST',
      url: '/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ username: 'disabled_user', password: 'pw' }),
    });
    expect(disabledRes.statusCode).toBe(403);
    expect(disabledRes.json()).toMatchObject({ code: 'USER_DISABLED' });

    const conflictRes = await instance.inject({
      method: 'POST',
      url: '/admin/works',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({
        title: 'DUPLICATE',
        contentType: 'Manga',
        lengthType: 'Short',
        description: 'test work description',
        author: 'author',
      }),
    });
    expect(conflictRes.statusCode).toBe(409);
    expect(conflictRes.json()).toMatchObject({ code: 'WORK_TITLE_CONFLICT' });

    // 3. 413 超字节上限与 415 禁压缩/非 JSON 媒体类型
    const tooLargeRes = await instance.inject({
      method: 'POST',
      url: '/auth/login',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ username: 'editor', password: 'x'.repeat(200) }),
    });
    expect(tooLargeRes.statusCode).toBe(413);
    expect(tooLargeRes.json()).toMatchObject({ code: 'PAYLOAD_TOO_LARGE' });

    const gzipRes = await instance.inject({
      method: 'POST',
      url: '/auth/login',
      headers: {
        'content-type': 'application/json',
        'content-encoding': 'gzip',
      },
      payload: JSON.stringify({ username: 'editor', password: 'pw' }),
    });
    expect(gzipRes.statusCode).toBe(415);
    expect(gzipRes.json()).toMatchObject({ code: 'UNSUPPORTED_MEDIA_TYPE' });
  });

  it('验证全局 JWT 守卫、SuperAdmin 守卫与分级限流 429', async () => {
    const instance = await createTestApp();

    const unauthRes = await instance.inject({ method: 'GET', url: '/smoke/protected' });
    expect(unauthRes.statusCode).toBe(401);

    const normalToken = await signTestToken({ id: 2, username: 'editor', role: Role.Normal });
    const superToken = await signTestToken({ id: 1, username: 'admin', role: Role.SuperAdmin });

    const normalProtected = await instance.inject({
      method: 'GET',
      url: '/smoke/protected',
      headers: { authorization: `Bearer ${normalToken}` },
    });
    expect(normalProtected.statusCode).toBe(200);
    expect(normalProtected.json()).toEqual({
      user: { id: 2, username: 'editor', role: Role.Normal },
    });

    const normalSuper = await instance.inject({
      method: 'GET',
      url: '/smoke/super-admin',
      headers: { authorization: `Bearer ${normalToken}` },
    });
    expect(normalSuper.statusCode).toBe(403);

    const adminSuper = await instance.inject({
      method: 'GET',
      url: '/smoke/super-admin',
      headers: { authorization: `Bearer ${superToken}` },
    });
    expect(adminSuper.statusCode).toBe(200);

    // 限流：第 1、2 次放行，第 3 次返回 429
    expect((await instance.inject({ method: 'GET', url: '/smoke/throttled' })).statusCode).toBe(
      200,
    );
    expect((await instance.inject({ method: 'GET', url: '/smoke/throttled' })).statusCode).toBe(
      200,
    );
    const throttledRes = await instance.inject({ method: 'GET', url: '/smoke/throttled' });
    expect(throttledRes.statusCode).toBe(429);
    expect(throttledRes.json()).toMatchObject({ code: 'TOO_MANY_REQUESTS' });
  });

  it('验证 Scalar 文档开关（关返回 404，开返回 OpenAPI 3.1 与 HTML）与健康探针', async () => {
    const disabledApp = await createTestApp({ docsEnabled: false, dbHealthy: true });
    expect((await disabledApp.inject({ method: 'GET', url: '/openapi.json' })).statusCode).toBe(
      404,
    );
    expect((await disabledApp.inject({ method: 'GET', url: '/docs' })).statusCode).toBe(404);

    const healthz = await disabledApp.inject({ method: 'GET', url: '/healthz' });
    expect(healthz.statusCode).toBe(200);
    expect(healthz.json()).toMatchObject({ status: 'ok' });

    const readyz = await disabledApp.inject({ method: 'GET', url: '/readyz' });
    expect(readyz.statusCode).toBe(200);
    expect(readyz.json()).toEqual({ status: 'ok', database: 'up' });

    await disabledApp.close();
    app = undefined;

    const enabledApp = await createTestApp({ docsEnabled: true, dbHealthy: false });
    const specRes = await enabledApp.inject({ method: 'GET', url: '/openapi.json' });
    expect(specRes.statusCode).toBe(200);
    const spec = specRes.json<{ openapi: string; paths: Record<string, unknown> }>();
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.paths).toHaveProperty('/auth/login');

    const docsRes = await enabledApp.inject({ method: 'GET', url: '/docs' });
    expect(docsRes.statusCode).toBe(200);
    expect(docsRes.headers['content-type'] ?? '').toContain('text/html');
    expect(docsRes.body).toContain('scalar');

    const unhealthyReadyz = await enabledApp.inject({ method: 'GET', url: '/readyz' });
    expect(unhealthyReadyz.statusCode).toBe(503);
    expect(unhealthyReadyz.json()).toEqual({ status: 'error', database: 'down' });
  });
});
