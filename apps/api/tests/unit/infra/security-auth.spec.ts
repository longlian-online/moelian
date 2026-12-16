import { Controller, Get, Post } from '@nestjs/common';
import { NodeAdapter } from '@nestjs/platform-node';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppConfigModule } from '#infra/config/app-config.module.ts';
import { AppConfigService } from '#infra/config/app-config.service.ts';
import { ErrorsModule } from '#infra/errors/errors.module.ts';
import { ObservabilityModule } from '#infra/observability/observability.module.ts';
import {
  CurrentUser,
  OptionalUserAuth,
  Public,
  RequiredCurrentUser,
  UserAuth,
} from '#infra/security/auth.decorators.ts';
import { SecurityModule } from '#infra/security/security.module.ts';
import {
  USER_SESSION_VERIFIER,
  UserSessionVerifierRegistry,
} from '#infra/security/user-session-verifier.ts';
import type {
  AuthUser,
  UserSessionVerificationResult,
  UserSessionVerifier,
} from '#infra/security/user-session-verifier.ts';
import { USER_SESSION_COOKIE } from '@moelian/contracts/user';

import { configureApiApp } from '../../../src/app.module.ts';

const TEST_JWT_SECRET = 'security-auth-test-jwt-secret-at-least-32-chars';
const MAIN_ORIGIN = 'https://moelian.example.com';
const ADMIN_ORIGIN = 'https://admin.example.com';

const DEMO_USER: AuthUser = {
  id: 42,
  username: 'reader_one',
  nickname: '测试读者',
  email: 'reader@example.com',
  sessionId: '00000000-0000-4000-8000-000000000042',
};

const readSetCookie = (headers: Record<string, unknown>): string => {
  const raw = headers['set-cookie'];
  return Array.isArray(raw) ? raw.join('; ') : typeof raw === 'string' ? raw : '';
};

@Controller()
class SecurityProbeController {
  @Public()
  @Get('public/ping')
  publicPing() {
    return { ok: true };
  }

  @Get('admin/ping')
  adminPing() {
    return { ok: true };
  }

  @OptionalUserAuth()
  @Get('user/auth/session')
  userSession(@CurrentUser() user: AuthUser | undefined) {
    return { user: user ?? null };
  }

  @UserAuth()
  @Get('user/me')
  userMe(@RequiredCurrentUser() user: AuthUser) {
    return { user };
  }

  @UserAuth()
  @Post('user/action')
  userAction(@RequiredCurrentUser() user: AuthUser) {
    return { actor: user.username };
  }
}

describe('Route-scoped CORS & UserAuthGuard', () => {
  let app: NestNodeApplication;
  let verifyMock: ReturnType<
    typeof vi.fn<(rawToken: string) => Promise<UserSessionVerificationResult>>
  >;

  beforeAll(async () => {
    verifyMock = vi.fn<(rawToken: string) => Promise<UserSessionVerificationResult>>();
    const verifier: UserSessionVerifier = {
      verifySessionCookie: (rawToken) => verifyMock(rawToken),
    };

    const moduleRef = await Test.createTestingModule({
      imports: [
        AppConfigModule.forRoot({
          env: {
            NODE_ENV: 'test',
            DATABASE_URL: 'postgresql://moelian:moelian@127.0.0.1:5432/moelian_test',
            JWT_SECRET: TEST_JWT_SECRET,
            MAIN_ALLOWED_ORIGINS: MAIN_ORIGIN,
            ADMIN_ALLOWED_ORIGINS: ADMIN_ORIGIN,
          },
        }),
        ObservabilityModule,
        ErrorsModule,
        SecurityModule,
      ],
      controllers: [SecurityProbeController],
    }).compile();

    moduleRef.get(UserSessionVerifierRegistry).register(verifier);

    app = moduleRef.createNestApplication<NestNodeApplication>(new NodeAdapter(), {
      bodyParser: false,
    });
    configureApiApp(app, app.get(AppConfigService));
    await app.init();
  });

  beforeEach(() => {
    verifyMock.mockReset();
  });

  afterAll(async () => {
    await app.close();
  });

  it('按路由前缀严格隔离 CORS 凭据白名单：主站不能带凭据访问 /admin，管理端不能带凭据访问 /user，/public 永不开启凭据', async () => {
    const userFromMain = await app.inject({
      method: 'GET',
      url: '/user/auth/session',
      headers: { origin: MAIN_ORIGIN },
    });
    expect(userFromMain.headers['access-control-allow-origin']).toBe(MAIN_ORIGIN);
    expect(userFromMain.headers['access-control-allow-credentials']).toBe('true');

    const userFromAdmin = await app.inject({
      method: 'GET',
      url: '/user/auth/session',
      headers: { origin: ADMIN_ORIGIN },
    });
    expect(userFromAdmin.headers['access-control-allow-origin']).toBeUndefined();
    expect(userFromAdmin.headers['access-control-allow-credentials']).toBeUndefined();

    const adminFromMain = await app.inject({
      method: 'OPTIONS',
      url: '/admin/ping',
      headers: {
        origin: MAIN_ORIGIN,
        'access-control-request-method': 'GET',
      },
    });
    expect(adminFromMain.headers['access-control-allow-origin']).toBeUndefined();
    expect(adminFromMain.headers['access-control-allow-credentials']).toBeUndefined();

    const adminFromAdmin = await app.inject({
      method: 'OPTIONS',
      url: '/admin/ping',
      headers: {
        origin: ADMIN_ORIGIN,
        'access-control-request-method': 'GET',
      },
    });
    expect(adminFromAdmin.headers['access-control-allow-origin']).toBe(ADMIN_ORIGIN);
    expect(adminFromAdmin.headers['access-control-allow-credentials']).toBe('true');

    const publicFromMain = await app.inject({
      method: 'GET',
      url: '/public/ping',
      headers: { origin: MAIN_ORIGIN },
    });
    expect(publicFromMain.headers['access-control-allow-origin']).toBe(MAIN_ORIGIN);
    expect(publicFromMain.headers['access-control-allow-credentials']).toBeUndefined();
  });

  it('@OptionalUserAuth 无 Cookie 返回游客态，失效 Cookie 自动清理，滑动续期自动回写 Max-Age', async () => {
    const guestRes = await app.inject({
      method: 'GET',
      url: '/user/auth/session',
    });
    expect(guestRes.statusCode).toBe(200);
    expect(guestRes.headers['cache-control']).toBe('private, no-store');
    expect(guestRes.json()).toEqual({ user: null });
    expect(verifyMock).not.toHaveBeenCalled();

    verifyMock.mockResolvedValueOnce({ status: 'invalid' });
    const deadRes = await app.inject({
      method: 'GET',
      url: '/user/auth/session',
      headers: { cookie: `${USER_SESSION_COOKIE}=dead-token` },
    });
    expect(deadRes.statusCode).toBe(200);
    expect(deadRes.json()).toEqual({ user: null });
    const clearedCookie = readSetCookie(deadRes.headers);
    expect(clearedCookie).toContain(`${USER_SESSION_COOKIE}=`);
    expect(clearedCookie).toContain('Path=/user');
    expect(clearedCookie).toContain('Expires=Thu, 01 Jan 1970');

    verifyMock.mockResolvedValueOnce({
      status: 'valid',
      user: DEMO_USER,
      renewedMaxAgeSeconds: 604_800,
    });
    const renewedRes = await app.inject({
      method: 'GET',
      url: '/user/auth/session',
      headers: { cookie: `${USER_SESSION_COOKIE}=valid-token` },
    });
    expect(renewedRes.statusCode).toBe(200);
    expect(renewedRes.json()).toEqual({ user: DEMO_USER });
    const renewedCookie = readSetCookie(renewedRes.headers);
    expect(renewedCookie).toContain(`${USER_SESSION_COOKIE}=valid-token`);
    expect(renewedCookie).toContain('Max-Age=604800');
    expect(renewedCookie).toContain('HttpOnly');
    expect(renewedCookie).toContain('SameSite=Lax');
    expect(renewedCookie).toContain('Path=/user');
  });

  it('@UserAuth 隔离管理端 Bearer JWT、清理失效 Cookie 并对写请求强制校验主站 Origin', async () => {
    const adminJwt = await new SignJWT({ username: 'admin' })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('1')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(new TextEncoder().encode(TEST_JWT_SECRET));

    const adminTokenOnUserRoute = await app.inject({
      method: 'GET',
      url: '/user/me',
      headers: { authorization: `Bearer ${adminJwt}` },
    });
    expect(adminTokenOnUserRoute.statusCode).toBe(401);

    const adminRouteWithAdminJwt = await app.inject({
      method: 'GET',
      url: '/admin/ping',
      headers: { authorization: `Bearer ${adminJwt}` },
    });
    expect(adminRouteWithAdminJwt.statusCode).toBe(200);

    verifyMock.mockResolvedValueOnce({ status: 'invalid' });
    const invalidCookieRes = await app.inject({
      method: 'GET',
      url: '/user/me',
      headers: { cookie: `${USER_SESSION_COOKIE}=revoked-token` },
    });
    expect(invalidCookieRes.statusCode).toBe(401);
    expect(readSetCookie(invalidCookieRes.headers)).toContain('Expires=Thu, 01 Jan 1970');

    verifyMock.mockClear();
    const missingOriginWrite = await app.inject({
      method: 'POST',
      url: '/user/action',
      headers: { cookie: `${USER_SESSION_COOKIE}=valid-token` },
    });
    expect(missingOriginWrite.statusCode).toBe(403);
    expect(verifyMock).not.toHaveBeenCalled();

    const adminOriginWrite = await app.inject({
      method: 'POST',
      url: '/user/action',
      headers: {
        origin: ADMIN_ORIGIN,
        cookie: `${USER_SESSION_COOKIE}=valid-token`,
      },
    });
    expect(adminOriginWrite.statusCode).toBe(403);

    verifyMock.mockResolvedValueOnce({ status: 'valid', user: DEMO_USER });
    const validWrite = await app.inject({
      method: 'POST',
      url: '/user/action',
      headers: {
        origin: MAIN_ORIGIN,
        cookie: `${USER_SESSION_COOKIE}=valid-token`,
      },
    });
    expect(validWrite.statusCode).toBe(201);
    expect(validWrite.headers['cache-control']).toBe('private, no-store');
    expect(validWrite.json()).toEqual({ actor: 'reader_one' });
  });

  it('UserSessionVerifierRegistry 支持构造期通过 USER_SESSION_VERIFIER 注入，未注册时 fail-closed', async () => {
    const emptyRegistry = new UserSessionVerifierRegistry();
    await expect(emptyRegistry.verifySessionCookie('any')).rejects.toThrow(
      '用户会话校验器尚未注册',
    );

    const moduleRef = await Test.createTestingModule({
      providers: [
        {
          provide: USER_SESSION_VERIFIER,
          useValue: {
            verifySessionCookie: async () => ({ status: 'valid', user: DEMO_USER }),
          } satisfies UserSessionVerifier,
        },
        UserSessionVerifierRegistry,
      ],
    }).compile();

    const injectedRegistry = moduleRef.get(UserSessionVerifierRegistry);
    await expect(injectedRegistry.verifySessionCookie('token')).resolves.toEqual({
      status: 'valid',
      user: DEMO_USER,
    });
    await moduleRef.close();
  });
});
