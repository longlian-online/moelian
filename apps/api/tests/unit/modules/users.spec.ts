import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { MailMessage } from '#infra/mail/mail.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { UserSessionsService } from '#modules/sessions/user-sessions.service.ts';
import { UsersService } from '#modules/users/users.service.ts';
import { VerificationStoreService } from '#modules/verification/verification-store.service.ts';
import { VerificationService } from '#modules/verification/verification.service.ts';
import { AccountStatus, ResourceStatus, ResourceType } from '@moelian/contracts/common';

import { createFakeOrchestrator, createFakeStorage } from '../../helpers/fake-storage.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';

const CODE_PATTERN = /(\d{6})/;

const createConfig = (): AppConfigService =>
  ({
    auth: { jwtSecret: 'users-service-unit-test-secret-32-chars-minimum' },
    redis: { url: undefined, keyPrefix: 'test' },
  }) as unknown as AppConfigService;

const createLogger = (): AppLoggerService =>
  ({
    info: vi.fn<() => void>(),
    warn: vi.fn<() => void>(),
    error: vi.fn<() => void>(),
    debug: vi.fn<() => void>(),
  }) as unknown as AppLoggerService;

describe('UsersService', () => {
  let testDb: PgliteTestDb;
  let userSessionsService: UserSessionsService;
  let verificationService: VerificationService;
  let usersService: UsersService;
  let sentMails: Array<MailMessage>;

  const createServices = () => {
    sentMails = [];
    const config = createConfig();
    const mail = {
      assertAvailable: vi.fn<() => void>(),
      send: vi.fn<(msg: MailMessage) => Promise<void>>().mockImplementation(async (msg) => {
        sentMails.push(msg);
      }),
    };
    const storage = createFakeStorage();
    const resourceUrlService = new ResourceUrlService(storage);
    const resourcesService = new ResourcesService(
      testDb.db,
      storage,
      createFakeOrchestrator(),
      createLogger(),
      resourceUrlService,
    );
    const store = new VerificationStoreService(config, null);
    verificationService = new VerificationService(store, mail, config, createLogger());
    userSessionsService = new UserSessionsService(testDb.db, resourceUrlService);
    usersService = new UsersService(
      testDb.db,
      userSessionsService,
      verificationService,
      resourceUrlService,
      resourcesService,
      config,
      null,
    );
  };

  const readLastCode = (): string => {
    const last = sentMails.at(-1);
    const match = last ? CODE_PATTERN.exec(last.text) : null;
    if (!match?.[1]) {
      throw new Error('未捕获到验证码邮件');
    }
    return match[1];
  };

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
    createServices();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('完成注册（安全派生默认 nickname）、改昵称、改密全端踢出与找回密码全链路', async () => {
    await usersService.sendVerificationCode({ email: 'Reader@Example.com', purpose: 'register' });
    const registerCode = readLastCode();

    const created = await usersService.register({
      email: 'Reader@Example.com',
      password: 'Password123',
      code: registerCode,
    });
    expect(created).toEqual({
      id: created.id,
      nickname: 'reader',
      email: 'reader@example.com',
    });

    const dbUser = await testDb.db.orm.public.User.where({ id: created.id }).first();
    expect(dbUser?.email_verified_at).toBeInstanceOf(Date);

    // 查重命中活跃账号，且重复邮箱冲突仅报邮箱已注册
    await expect(
      usersService.checkActiveConflicts({ email: 'READER@example.com' }),
    ).resolves.toEqual({ emailTaken: true });
    await expect(
      usersService.sendVerificationCode({ email: 'READER@example.com', purpose: 'register' }),
    ).rejects.toMatchObject({
      code: 'USER_ACCOUNT_CONFLICT',
      message: '邮箱已注册',
      data: { email: true },
    });

    // 支持邮箱登录
    await expect(
      usersService.verifyCredentials({ account: 'READER@example.com', password: 'Password123' }),
    ).resolves.toEqual(created);

    // 修改昵称
    const renamed = await usersService.updateNickname(created.id, '  新昵称花花  ');
    expect(renamed.nickname).toBe('新昵称花花');

    // 创建两个设备会话后改密，应原子吊销全部设备会话
    await userSessionsService.createSession({ userId: created.id });
    await userSessionsService.createSession({ userId: created.id });

    await expect(
      usersService.changePassword(created.id, {
        currentPassword: 'WrongPassword1',
        newPassword: 'Password456',
      }),
    ).rejects.toMatchObject({ code: 'CURRENT_PASSWORD_INVALID', status: 400 });

    await usersService.changePassword(created.id, {
      currentPassword: 'Password123',
      newPassword: 'Password456',
    });
    expect(
      (
        await testDb.db.orm.public.UserSession.where({
          user_id: created.id,
          revoked_at: null,
        }).aggregate((a) => ({ count: a.count() }))
      ).count,
    ).toBe(0);

    // 找回密码重置并再次撤销全部会话
    await userSessionsService.createSession({ userId: created.id });
    await usersService.sendVerificationCode({
      email: 'reader@example.com',
      purpose: 'reset_password',
    });
    const resetCode = readLastCode();
    await usersService.resetPassword({
      email: 'reader@example.com',
      code: resetCode,
      newPassword: 'Password789',
    });
    expect(
      (
        await testDb.db.orm.public.UserSession.where({
          user_id: created.id,
          revoked_at: null,
        }).aggregate((a) => ({ count: a.count() }))
      ).count,
    ).toBe(0);
    await expect(
      usersService.verifyCredentials({ account: 'reader@example.com', password: 'Password789' }),
    ).resolves.toMatchObject({ id: created.id, nickname: '新昵称花花' });
  });

  it('超长邮箱注册时默认昵称安全截断至 24 字符且不暴露完整邮箱', async () => {
    const longLocal = 'very_long_reader_email_prefix_2026';
    const longEmail = `${longLocal}@example.com`;
    await usersService.sendVerificationCode({ email: longEmail, purpose: 'register' });
    const created = await usersService.register({
      email: longEmail,
      password: 'Password123',
      code: readLastCode(),
    });
    expect(created.nickname).toBe(longLocal.slice(0, 24));
    expect(created.nickname.length).toBe(24);
    expect(created.nickname).not.toContain('@');
  });

  it('注销账号需校验原密码、软删除并全端踢出，且注销后允许原邮箱重新注册', async () => {
    await usersService.sendVerificationCode({ email: 'reborn@example.com', purpose: 'register' });
    const firstUser = await usersService.register({
      email: 'reborn@example.com',
      password: 'Password123',
      code: readLastCode(),
    });
    const session = await userSessionsService.createSession({ userId: firstUser.id });
    const avatar = await testDb.db.orm.public.Resource.create({
      type: ResourceType.Avatar,
      creator_id: firstUser.id,
      key: 'Avatar/reborn-active.webp',
      size: 512n,
      status: ResourceStatus.Active,
    });
    await testDb.db.orm.public.User.where({ id: firstUser.id }).updateFirst({
      avatar_id: avatar.id,
    });

    await expect(usersService.deleteAccount(firstUser.id, 'WrongPassword1')).rejects.toMatchObject({
      code: 'CURRENT_PASSWORD_INVALID',
      status: 400,
    });

    await usersService.deleteAccount(firstUser.id, 'Password123');

    expect(
      await testDb.db.orm.public.User.where({ id: firstUser.id }).select('avatar_id').first(),
    ).toEqual({ avatar_id: null });
    expect(
      await testDb.db.orm.public.Resource.where({ id: avatar.id }).select('status').first(),
    ).toEqual({ status: ResourceStatus.Deprecated });

    await expect(userSessionsService.verifySessionCookie(session.rawToken)).resolves.toEqual({
      status: 'invalid',
    });
    await expect(
      usersService.checkActiveConflicts({
        email: 'reborn@example.com',
      }),
    ).resolves.toEqual({ emailTaken: false });

    // 重新建立服务实例避开 60s 同邮箱冷却以验证重注册
    createServices();
    await usersService.sendVerificationCode({ email: 'reborn@example.com', purpose: 'register' });
    const rebornUser = await usersService.register({
      email: 'reborn@example.com',
      password: 'Password999',
      code: readLastCode(),
    });
    expect(rebornUser.id).not.toBe(firstUser.id);
    expect(rebornUser.email).toBe('reborn@example.com');
  });

  it('登录连续失败达到上限触发按账号退避锁定，禁用账号不泄露差异信息', async () => {
    await usersService.sendVerificationCode({ email: 'lock@example.com', purpose: 'register' });
    const user = await usersService.register({
      email: 'lock@example.com',
      password: 'Password123',
      code: readLastCode(),
    });

    for (let i = 0; i < 10; i += 1) {
      await expect(
        usersService.verifyCredentials({ account: 'lock@example.com', password: 'WrongPassword' }),
      ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS', status: 401 });
    }
    await expect(
      usersService.verifyCredentials({ account: 'lock@example.com', password: 'Password123' }),
    ).rejects.toMatchObject({ code: 'TOO_MANY_REQUESTS', status: 429 });

    // 另一未锁定账号验证禁用状态不泄露差异信息
    await usersService.sendVerificationCode({ email: 'disabled@example.com', purpose: 'register' });
    const disabledUser = await usersService.register({
      email: 'disabled@example.com',
      password: 'Password123',
      code: readLastCode(),
    });
    await testDb.db.orm.public.User.where({ id: disabledUser.id }).updateFirst({
      status: AccountStatus.Disabled,
    });
    await expect(
      usersService.verifyCredentials({
        account: 'disabled@example.com',
        password: 'Password123',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS', status: 401 });
    expect(user.id).not.toBe(disabledUser.id);
  });
});
