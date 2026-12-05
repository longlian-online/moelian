import bcrypt from 'bcrypt';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppConfigService } from '#infra/config/app-config.service.ts';
import type { CosService } from '#infra/cos/cos.service.ts';
import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import { AdminsMapper } from '#modules/admins/admins.mapper.ts';
import { AdminsService } from '#modules/admins/admins.service.ts';
import { AuthMapper } from '#modules/auth/auth.mapper.ts';
import { AuthService } from '#modules/auth/auth.service.ts';
import { TokenService } from '#modules/auth/token.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { SessionsService } from '#modules/sessions/sessions.service.ts';
import { AccountStatus, ResourceStatus, ResourceType } from '@moelian/db';

import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

const TEST_JWT_SECRET = 'auth-unit-test-jwt-secret-at-least-32-characters';

describe('AuthService', () => {
  let testDb: PgliteTestDb;
  let service: AuthService;
  let loggerWarn: ReturnType<typeof vi.fn<() => void>>;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    const config = {
      auth: { jwtSecret: TEST_JWT_SECRET },
    } as unknown as AppConfigService;
    const cos = {
      getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
      getPresignedUploadUrl: vi.fn<() => string>(),
      deleteObject: vi.fn<() => Promise<void>>(),
      deleteDirectory: vi.fn<() => Promise<void>>(),
    } as unknown as CosService;
    const resourceUrlService = new ResourceUrlService(cos);
    const sessionsService = new SessionsService(testDb.db);

    loggerWarn = vi.fn<() => void>();
    const logger = {
      warn: loggerWarn,
      info: vi.fn<() => void>(),
      error: vi.fn<() => void>(),
    } as unknown as AppLoggerService;

    const resourcesService = new ResourcesService(testDb.db, cos, logger);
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
    readonly username?: string;
    readonly password?: string;
    readonly status?: AccountStatus;
  }) =>
    testDb.db.admin.create({
      data: {
        username: overrides?.username ?? 'editor_one',
        nickname: '编辑一号',
        password: bcrypt.hashSync(overrides?.password ?? 'Password123', 4),
        status: overrides?.status ?? AccountStatus.Active,
      },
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
    expect(await testDb.db.adminRefreshSession.count({ where: { admin_id: admin.id } })).toBe(1);

    await expect(
      service.login({ username: 'editor_one', password: 'WrongPassword1' }, {}),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS', status: 401 });

    await testDb.db.admin.update({
      where: { id: admin.id },
      data: { status: AccountStatus.Disabled },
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

    const activeCount = await testDb.db.adminRefreshSession.count({
      where: { admin_id: admin.id, revoked_at: null },
    });
    expect(activeCount).toBe(0);
    await expect(service.refresh(rotated.refreshToken, {})).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      status: 401,
    });
  });

  it('刷新令牌在管理员被禁用时吊销整链并抛出 ADMIN_DISABLED', async () => {
    const admin = await seedAdmin();
    const loginRes = await service.login({ username: 'editor_one', password: 'Password123' }, {});

    await testDb.db.admin.update({
      where: { id: admin.id },
      data: { status: AccountStatus.Disabled },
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

    const activeCount = await testDb.db.adminRefreshSession.count({
      where: { admin_id: admin.id, revoked_at: null },
    });
    expect(activeCount).toBe(0);
  });

  it('updateProfile 更新当前管理员昵称与头像并返回最新 AuthAdmin', async () => {
    const admin = await seedAdmin();
    const avatar = await testDb.db.resource.create({
      data: {
        type: ResourceType.Avatar,
        key: 'Avatar/self.webp',
        size: 256n,
        status: ResourceStatus.Pending,
      },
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
});
