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
import { ReaderCodesService } from '#modules/readers/reader-codes.service.ts';
import { ReaderSessionsService } from '#modules/readers/reader-sessions.service.ts';
import { ReadersModule } from '#modules/readers/readers.module.ts';
import { ReadersService } from '#modules/readers/readers.service.ts';
import { AccountStatus } from '@moelian/db';

import { configureApiApp } from '../../../src/app.module.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

const PASSWORD = 'ReaderPassword!2026';
const EMAIL = 'reader@example.com';
const CODE_PATTERN = /\d{6}/;
const CODE_DIGEST_PATTERN = /^[0-9a-f]{64}$/;
const send = vi.fn<MailService['send']>();

const lastCode = (): string => {
  const message = send.mock.calls.at(-1)?.[0];
  const code = message?.text.match(CODE_PATTERN)?.[0];
  if (!code) throw new Error('测试邮箱没有收到验证码');
  return code;
};

describe('读者账号与 Bearer 会话', () => {
  let testDb: PgliteTestDb;
  let app: NestNodeApplication;
  let readers: ReadersService;
  let codes: ReaderCodesService;
  let sessions: ReaderSessionsService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    const moduleRef = await Test.createTestingModule({
      imports: [
        AppConfigModule.forRoot({
          env: {
            DATABASE_URL: 'postgresql://test:test@127.0.0.1:5432/moelian_api_test',
            JWT_SECRET: 'reader-test-secret-for-isolated-database-only',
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
        ReadersModule,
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

    readers = app.get(ReadersService);
    codes = app.get(ReaderCodesService);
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

  const registerReader = async (email = EMAIL, username = 'reader_one') => {
    await readers.sendCode(email);
    return readers.register({ email, username, password: PASSWORD, code: lastCode() });
  };

  it('发送验证码落摘要并受 60 秒冷却限制，发信失败自动释放预留', async () => {
    const first = await readers.sendCode(EMAIL);
    expect(first).toEqual({ delivery: 'file', resendAfterSeconds: 60 });

    const stored = await testDb.db.userEmailVerification.findUnique({ where: { email: EMAIL } });
    expect(stored?.code_hash).toMatch(CODE_DIGEST_PATTERN);
    expect(stored?.code_hash).not.toContain(lastCode());

    await expect(readers.sendCode(EMAIL)).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS' });

    await testDb.db.userEmailVerification.delete({ where: { email: EMAIL } });
    send.mockRejectedValueOnce(new Error('SMTP down'));
    await expect(readers.sendCode(EMAIL)).rejects.toThrow('SMTP down');
    expect(
      await testDb.db.userEmailVerification.findUnique({ where: { email: EMAIL } }),
    ).toBeNull();
  });

  it('验证码支持错误次数累加与上限锁定，核销后立即删除不可重放', async () => {
    await readers.sendCode(EMAIL);
    const validCode = lastCode();
    const wrongCode = validCode === '000000' ? '111111' : '000000';

    for (let i = 0; i < 5; i += 1) {
      await expect(
        readers.register({
          email: EMAIL,
          username: 'reader_one',
          password: PASSWORD,
          code: wrongCode,
        }),
      ).rejects.toMatchObject({ code: 'READER_CODE_INVALID' });
    }

    // 达到 5 次失败后，即使输入正确验证码也会被拒绝
    await expect(
      readers.register({
        email: EMAIL,
        username: 'reader_one',
        password: PASSWORD,
        code: validCode,
      }),
    ).rejects.toMatchObject({ code: 'READER_CODE_INVALID' });

    // 重新发码后可正常注册，且核销后不可重放
    await testDb.db.userEmailVerification.delete({ where: { email: EMAIL } });
    await readers.sendCode(EMAIL);
    const nextCode = lastCode();
    const issued = await readers.register({
      email: EMAIL,
      username: 'reader_one',
      password: PASSWORD,
      code: nextCode,
    });
    expect(issued.reader.username).toBe('reader_one');
    expect(issued.token).toHaveLength(43);
    expect(
      await testDb.db.userEmailVerification.findUnique({ where: { email: EMAIL } }),
    ).toBeNull();

    await expect(
      readers.register({
        email: EMAIL,
        username: 'reader_two',
        password: PASSWORD,
        code: nextCode,
      }),
    ).rejects.toMatchObject({ code: 'READER_CODE_INVALID' });
  });

  it('注册查重与唯一冲突报错准确区分用户名和邮箱冲突', async () => {
    await registerReader(EMAIL, 'reader_one');

    expect(
      await readers.checkRegistration({ username: 'reader_one', email: 'other@example.com' }),
    ).toEqual({ username: true, email: false });
    expect(await readers.checkRegistration({ username: 'fresh_name', email: EMAIL })).toEqual({
      username: false,
      email: true,
    });

    await expect(readers.sendCode(EMAIL)).rejects.toMatchObject({
      code: 'READER_ACCOUNT_CONFLICT',
      data: { username: false, email: true },
    });

    await readers.sendCode('second@example.com');
    await expect(
      readers.register({
        email: 'second@example.com',
        username: 'reader_one',
        password: PASSWORD,
        code: lastCode(),
      }),
    ).rejects.toMatchObject({
      code: 'READER_ACCOUNT_CONFLICT',
      data: { username: true, email: false },
    });
  });

  it('支持用户名或邮箱登录，拒绝错误密码和禁用账号，并校验过期/撤销会话', async () => {
    const registered = await registerReader(EMAIL, 'reader_one');
    expect(await readers.me(registered.token)).toEqual(registered.reader);

    const byEmail = await readers.login(
      { identifier: EMAIL, password: PASSWORD },
      registered.token,
    );
    expect(byEmail.reader).toEqual(registered.reader);
    expect(byEmail.token).not.toBe(registered.token);
    await expect(readers.me(registered.token)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(await readers.me(byEmail.token)).toEqual(registered.reader);

    await expect(
      readers.login({ identifier: 'reader_one', password: 'WrongPassword!2026' }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });

    await testDb.db.user.update({
      where: { id: registered.reader.id },
      data: { status: AccountStatus.Disabled },
    });
    await expect(readers.me(byEmail.token)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(
      readers.login({ identifier: 'reader_one', password: PASSWORD }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });

    await testDb.db.user.update({
      where: { id: registered.reader.id },
      data: { status: AccountStatus.Active },
    });
    await readers.logout(byEmail.token);
    await expect(readers.me(byEmail.token)).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
  });

  it('HTTP 端点通过响应体返回 token 并通过 Authorization Bearer 鉴权', async () => {
    const codeRes = await app.inject({
      method: 'POST',
      url: '/reader/auth/code',
      payload: { email: EMAIL },
    });
    expect(codeRes.statusCode).toBe(200);

    const registerRes = await app.inject({
      method: 'POST',
      url: '/reader/auth/register',
      payload: {
        username: 'http_reader',
        email: EMAIL,
        password: PASSWORD,
        code: lastCode(),
      },
    });
    expect(registerRes.statusCode).toBe(201);
    expect(registerRes.headers['set-cookie']).toBeUndefined();
    const registered = registerRes.json<{
      token: string;
      reader: { id: number; username: string };
    }>();
    expect(registered.token).toHaveLength(43);
    expect(registered.reader.username).toBe('http_reader');

    const meRes = await app.inject({
      method: 'GET',
      url: '/reader/me',
      headers: { authorization: `Bearer ${registered.token}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json()).toEqual(registered.reader);

    const unauthRes = await app.inject({ method: 'GET', url: '/reader/me' });
    expect(unauthRes.statusCode).toBe(401);

    const logoutRes = await app.inject({
      method: 'POST',
      url: '/reader/auth/logout',
      headers: { authorization: `Bearer ${registered.token}` },
    });
    expect(logoutRes.statusCode).toBe(204);

    const afterLogoutRes = await app.inject({
      method: 'GET',
      url: '/reader/me',
      headers: { authorization: `Bearer ${registered.token}` },
    });
    expect(afterLogoutRes.statusCode).toBe(401);
  });

  it('过期会话与过期验证码可通过 cleanExpired 清理', async () => {
    const issued = await registerReader(EMAIL, 'cleanup_reader');
    const expiredAt = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    await testDb.db.userSession.updateMany({
      where: { user_id: issued.reader.id },
      data: { expires_at: expiredAt },
    });

    await readers.sendCode('expired@example.com');
    await testDb.db.userEmailVerification.update({
      where: { email: 'expired@example.com' },
      data: { expires_at: expiredAt },
    });

    expect(await sessions.cleanExpired()).toBe(1);
    expect(await codes.cleanExpired()).toBe(1);
  });
});
