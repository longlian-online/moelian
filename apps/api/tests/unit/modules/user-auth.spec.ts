import type { NestNodeApplication } from '@nestjs/platform-node';
import { NodeAdapter } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppConfigModule } from '#infra/config/app-config.module.ts';
import { AppConfigService } from '#infra/config/app-config.service.ts';
import { DbModule } from '#infra/db/db.module.ts';
import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { ErrorsModule } from '#infra/errors/errors.module.ts';
import { MailModule } from '#infra/mail/mail.module.ts';
import type { MailMessage } from '#infra/mail/mail.service.ts';
import { MailService } from '#infra/mail/mail.service.ts';
import { ObservabilityModule } from '#infra/observability/observability.module.ts';
import { AppOrpcModule } from '#infra/orpc/orpc.module.ts';
import { SecurityModule } from '#infra/security/security.module.ts';
import { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { StorageModule } from '#infra/storage/storage.module.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { SessionsModule } from '#modules/sessions/sessions.module.ts';
import { UserAuthModule } from '#modules/user-auth/user-auth.module.ts';
import { UsersModule } from '#modules/users/users.module.ts';
import { VerificationModule } from '#modules/verification/verification.module.ts';
import { VerificationService } from '#modules/verification/verification.service.ts';
import { DAY_MS } from '@moelian/contracts/common';
import { USER_SESSION_COOKIE } from '@moelian/contracts/user';
import { countRows, staticDb } from '@moelian/db';

import { configureApiApp } from '../../../src/app.module.ts';
import { createFakeStorage } from '../../helpers/fake-storage.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';

const RESOURCE_STATUS = staticDb.nativeEnums.public.ResourceStatus.members;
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

describe('UserAuthController HTTP E2E（13 端点与单 Cookie 生命周期）', () => {
  let testDb: PgliteTestDb;
  let app: NestNodeApplication;
  let sentMails: Array<MailMessage>;
  const send = vi.fn<(msg: MailMessage) => Promise<void>>().mockImplementation(async (msg) => {
    sentMails.push(msg);
  });
  let storage: ReturnType<typeof createFakeStorage>;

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
    storage = createFakeStorage();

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
      ],
    })
      .overrideProvider(DB_CLIENT)
      .useValue(testDb.db)
      .overrideProvider(ObjectStorageService)
      .useValue(storage)
      .overrideProvider(MailService)
      .useValue({
        assertAvailable: vi.fn<() => void>(),
        send,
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
    vi.clearAllMocks();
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
      payload: JSON.stringify({ email: 'Reader_A@example.com' }),
    });
    expect(checkRes.statusCode).toBe(200);
    expect(checkRes.json()).toEqual({ email: false });

    const delivery = Promise.withResolvers<void>();
    send.mockImplementationOnce((msg) => {
      sentMails.push(msg);
      return delivery.promise;
    });
    const codeRes = await app.inject({
      method: 'POST',
      url: '/user/auth/code',
      headers: jsonHeaders,
      payload: JSON.stringify({ email: 'Reader_A@example.com', purpose: 'register' }),
    });
    expect(codeRes.statusCode).toBe(200);
    expect(codeRes.json()).toEqual({ resendAfterSeconds: 60 });
    delivery.resolve();
    const verification = app.get(VerificationService);
    await vi.waitFor(() => verification.peekVerify('Reader_A@example.com', lastCode(), 'register'));

    const registerRes = await app.inject({
      method: 'POST',
      url: '/user/auth/register',
      headers: jsonHeaders,
      payload: JSON.stringify({
        email: 'Reader_A@example.com',
        password: 'Password123',
        code: lastCode(),
      }),
    });
    expect(registerRes.statusCode).toBe(201);
    const createdProfile = registerRes.json<{
      id: number;
      nickname: string;
      email: string;
    }>();
    expect(createdProfile).toMatchObject({
      nickname: 'reader_a',
      email: 'reader_a@example.com',
    });

    // 3. 登录下发单一 HttpOnly Cookie（Path=/user）
    const loginRes = await app.inject({
      method: 'POST',
      url: '/user/auth/login',
      headers: jsonHeaders,
      payload: JSON.stringify({ account: 'Reader_A@example.com', password: 'Password123' }),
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
    await testDb.db.orm.public.UserSession.where({ user_id: createdProfile.id }).updateAndCount({
      expires_at: new Date(Date.now() + 2 * DAY_MS),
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
      payload: JSON.stringify({ account: 'reader_a@example.com', password: 'Password123' }),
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
      payload: JSON.stringify({ email: 'reader_a@example.com', purpose: 'reset_password' }),
    });
    expect(resetCodeRes.statusCode).toBe(200);
    await vi.waitFor(() =>
      verification.peekVerify('reader_a@example.com', lastCode(), 'reset_password'),
    );

    const resetRes = await app.inject({
      method: 'POST',
      url: '/user/auth/password/reset',
      headers: jsonHeaders,
      payload: JSON.stringify({
        email: 'reader_a@example.com',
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
      payload: JSON.stringify({ account: 'reader_a@example.com', password: 'Password789' }),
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
      payload: JSON.stringify({ email: 'reader_a@example.com' }),
    });
    expect(checkAfterDelete.statusCode).toBe(200);
    expect(checkAfterDelete.json()).toEqual({ email: false });
  });

  it('异步发信失败时释放冷却与配额，旧码不可用且重发后可正常注册', async () => {
    const jsonHeaders = {
      'content-type': 'application/json',
      origin: MAIN_ORIGIN,
    };
    const email = 'retry_reader@example.com';
    const verification = app.get(VerificationService);
    const failedDelivery = Promise.withResolvers<void>();
    send.mockImplementationOnce((msg) => {
      sentMails.push(msg);
      return failedDelivery.promise;
    });

    const firstRes = await app.inject({
      method: 'POST',
      url: '/user/auth/code',
      remoteAddress: '127.0.0.2',
      headers: jsonHeaders,
      payload: JSON.stringify({ email, purpose: 'register' }),
    });
    expect(firstRes.statusCode).toBe(200);
    const failedCode = lastCode();
    failedDelivery.reject(new Error('SMTP 邮件发送失败（ETIMEDOUT）'));

    // 等待后台失败回滚释放冷却，重新发码即可受理。
    await new Promise<void>((resolve) => {
      setImmediate(resolve);
    });
    const retryRes = await app.inject({
      method: 'POST',
      url: '/user/auth/code',
      remoteAddress: '127.0.0.2',
      headers: jsonHeaders,
      payload: JSON.stringify({ email, purpose: 'register' }),
    });
    expect(retryRes.statusCode).toBe(200);
    const retryCode = lastCode();
    await vi.waitFor(() => verification.peekVerify(email, retryCode, 'register'));

    const failedRegister = await app.inject({
      method: 'POST',
      url: '/user/auth/register',
      headers: jsonHeaders,
      payload: JSON.stringify({ email, password: 'Password123', code: failedCode }),
    });
    expect(failedRegister.statusCode).toBe(400);

    const retryRegister = await app.inject({
      method: 'POST',
      url: '/user/auth/register',
      headers: jsonHeaders,
      payload: JSON.stringify({ email, password: 'Password123', code: retryCode }),
    });
    expect(retryRegister.statusCode).toBe(201);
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
      payload: JSON.stringify({ email: 'readerb@example.com' }),
    });
    expect(adminCrossOrigin.statusCode).toBe(403);
    expect(adminCrossOrigin.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('头像直传校验归属和内容，换图事务释放旧资源，会话始终读取最新头像', async () => {
    const jsonHeaders = {
      'content-type': 'application/json',
      origin: MAIN_ORIGIN,
    };
    const registerAndLogin = async (email: string) => {
      await app.inject({
        method: 'POST',
        url: '/user/auth/code',
        headers: jsonHeaders,
        payload: JSON.stringify({ email, purpose: 'register' }),
      });
      const regRes = await app.inject({
        method: 'POST',
        url: '/user/auth/register',
        headers: jsonHeaders,
        payload: JSON.stringify({ email, password: 'Password123', code: lastCode() }),
      });
      expect(regRes.statusCode).toBe(201);
      const profile = regRes.json<{ id: number; nickname: string; email: string }>();
      const loginRes = await app.inject({
        method: 'POST',
        url: '/user/auth/login',
        headers: jsonHeaders,
        payload: JSON.stringify({ account: email, password: 'Password123' }),
      });
      expect(loginRes.statusCode).toBe(200);
      const token = extractSessionCookie(loginRes.headers).token;
      expect(token).toBeTruthy();
      return { profile, token: token ?? '' };
    };

    const { profile, token } = await registerAndLogin('avatar_reader@example.com');
    const authHeaders = {
      origin: MAIN_ORIGIN,
      cookie: `${USER_SESSION_COOKIE}=${token}`,
    };
    const post = (url: string, payload?: Record<string, number | string | undefined>) =>
      app.inject({
        method: 'POST',
        url,
        headers: payload ? { ...authHeaders, 'content-type': 'application/json' } : authHeaders,
        ...(payload ? { payload: JSON.stringify(payload) } : {}),
      });

    const upload = '/user/avatar/upload';
    const update = '/user/avatar/update';

    expect((await post(upload, { size: 2 * 1024 * 1024 })).statusCode).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: upload,
          headers: { 'content-type': 'application/json', origin: MAIN_ORIGIN },
          payload: JSON.stringify({ size: 256 }),
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: upload,
          headers: {
            'content-type': 'application/json',
            origin: ADMIN_ORIGIN,
            cookie: `${USER_SESSION_COOKIE}=${token}`,
          },
          payload: JSON.stringify({ size: 256 }),
        })
      ).statusCode,
    ).toBe(403);

    const image = await sharp({
      create: { width: 256, height: 256, channels: 3, background: 'red' },
    })
      .webp()
      .toBuffer();

    const prepare = async (bytes: Buffer, ext?: string) => {
      storage.headObject.mockResolvedValue({ size: bytes.length });
      vi.spyOn(globalThis, 'fetch').mockImplementation(
        async () =>
          new Response(new Uint8Array(bytes), {
            headers: { 'content-length': String(bytes.length) },
          }),
      );
      const res = await post(upload, { size: bytes.length, ext });
      expect(res.statusCode).toBe(200);
      expect(res.json<{ url: string }>().url).toContain(`.${ext ?? 'webp'}?`);
      return res.json<{ id: number }>().id;
    };

    const resources = app.get(ResourcesService);
    const { profile: otherUser } = await registerAndLogin('avatar_other@example.com');
    const other = await resources.create(
      { type: 'Avatar', ext: 'webp', size: image.length },
      otherUser.id,
    );

    try {
      expect((await post(update, { resourceId: other.id })).statusCode).toBe(400);

      const invalid = await prepare(Buffer.from('invalid'));
      expect((await post(update, { resourceId: invalid })).statusCode).toBe(400);

      const first = await prepare(image);
      await expect(
        testDb.db.transaction((tx) => resources.activateInTx(first, 'Avatar', tx)),
      ).rejects.toMatchObject({ code: 'RESOURCE_INVALID' });

      const saved = await post(update, { resourceId: first });
      expect(saved.statusCode).toBe(200);
      const url = saved.json<{ avatarUrl: string }>().avatarUrl;
      expect(url).toContain('https://cdn.example.com/Avatar/');

      const meRes = await app.inject({
        method: 'GET',
        url: '/user/me',
        headers: { cookie: `${USER_SESSION_COOKIE}=${token}` },
      });
      expect(meRes.json<{ avatarUrl?: string }>().avatarUrl).toBe(url);

      const sessionRes = await app.inject({
        method: 'GET',
        url: '/user/auth/session',
        headers: { cookie: `${USER_SESSION_COOKIE}=${token}` },
      });
      expect(sessionRes.json<{ avatarUrl?: string }>().avatarUrl).toBe(url);

      const reLoginRes = await app.inject({
        method: 'POST',
        url: '/user/auth/login',
        headers: jsonHeaders,
        payload: JSON.stringify({ account: 'avatar_reader@example.com', password: 'Password123' }),
      });
      expect(reLoginRes.json<{ avatarUrl?: string }>().avatarUrl).toBe(url);

      // 正式对象独立落库为 Active，原临时上传对象转为 Deprecated 延迟回收
      const activeFirst = await testDb.db.orm.public.Resource.where((r) =>
        r.user.some({ id: profile.id }),
      ).firstOrThrow();
      expect(activeFirst.id).not.toBe(first);
      expect(activeFirst).toMatchObject({ creator_id: profile.id, status: 'Active' });
      expect((await resources.findById(first))?.status).toBe('Deprecated');
      // 已生效正式 ID 与已消费临时 ID 均不可再次提交绑定
      expect((await post(update, { resourceId: activeFirst.id })).statusCode).toBe(400);
      expect(storage.putObject).toHaveBeenCalledTimes(1);
      expect((await post(update, { resourceId: first })).statusCode).toBe(400);
      await expect(resources.verify(activeFirst.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });

      const png = await sharp({
        create: { width: 512, height: 512, channels: 4, background: '#ff000080' },
      })
        .png()
        .toBuffer();
      const second = await prepare(png, 'png');
      // 模拟资料更新事务失败：临时资源维持 Pending 可直接重试，旧头像保持 Active
      await expect(
        testDb.db.transaction(async (tx) => {
          await resources.bindUserResourceInTx(tx, {
            creatorId: profile.id,
            resourceId: null,
            pendingResourceId: second,
            replacedResourceId: activeFirst.id,
            type: 'Avatar',
          });
          throw new Error('模拟资料更新失败');
        }),
      ).rejects.toThrow('模拟资料更新失败');
      expect((await resources.findById(activeFirst.id))?.status).toBe('Active');
      expect((await resources.findById(second))?.status).toBe('Pending');

      const replaced = await post(update, { resourceId: second });
      expect(storage.putObject).toHaveBeenCalledTimes(2);
      expect(replaced.statusCode).toBe(200);
      const stored = storage.putObject.mock.calls[1];
      expect(stored?.[2]).toBe('image/webp');
      expect(await sharp(stored?.[1]).metadata()).toMatchObject({
        format: 'webp',
        width: 512,
        height: 512,
        hasAlpha: true,
      });
      const replacedUrl = replaced.json<{ avatarUrl: string }>().avatarUrl;
      expect(replacedUrl.endsWith('.webp')).toBe(true);
      expect(replacedUrl).not.toBe(url);
      expect((await resources.findById(activeFirst.id))?.status).toBe('Deprecated');
      expect((await resources.findById(second))?.status).toBe('Deprecated');
      const activeSecond = await testDb.db.orm.public.Resource.where((r) =>
        r.user.some({ id: profile.id }),
      ).firstOrThrow();
      expect(activeSecond.status).toBe('Active');

      // 过期清理回收 Pending / Deprecated，保留 Active
      await testDb.db.orm.public.Resource.where((r) =>
        r.status.in([RESOURCE_STATUS.Pending, RESOURCE_STATUS.Deprecated]),
      ).updateAndCount({
        updated_at: new Date(Date.now() - 3_600_000),
      });
      await resources.cleanExpiredResources(new Date());
      expect(storage.deleteObject).toHaveBeenCalledWith(activeFirst.key);
      expect(await resources.findById(activeFirst.id)).toBeNull();
      expect(await countRows(testDb.db.orm.public.Resource)).toBe(1);
    } finally {
      vi.restoreAllMocks();
    }
  });
});
