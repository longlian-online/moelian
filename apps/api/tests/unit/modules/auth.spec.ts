import { randomUUID } from 'node:crypto';

import bcrypt from 'bcrypt';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { Role, Status } from '@moelian/db';

import type { AppConfigService } from '../../../src/infra/config/app-config.module.ts';
import { parseEnv } from '../../../src/infra/config/env.schema.ts';
import type { CosService } from '../../../src/infra/cos/cos.service.ts';
import { RefreshSessionRevoker } from '../../../src/infra/db/refresh-session-revoker.ts';
import type { AppLoggerService } from '../../../src/infra/observability/logger.service.ts';
import { AuthMapper } from '../../../src/modules/auth/auth.mapper.ts';
import { AuthService } from '../../../src/modules/auth/auth.service.ts';
import { TokenService } from '../../../src/modules/auth/token.service.ts';
import { ResourceUrlService } from '../../../src/modules/resources/resource-url.service.ts';
import { UsersMapper } from '../../../src/modules/users/users.mapper.ts';
import { UsersService } from '../../../src/modules/users/users.service.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

const TEST_ENV_CONFIG = parseEnv({
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://smoke:smoke@127.0.0.1:5432/moelian_api_test',
  JWT_SECRET: 'auth-unit-test-jwt-secret-at-least-32-characters',
});

describe('AuthService', () => {
  let testDb: PgliteTestDb;
  let service: AuthService;
  let usersService: UsersService;
  let loggerWarn: ReturnType<typeof vi.fn<() => void>>;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    const config = {
      auth: TEST_ENV_CONFIG.auth,
      isProduction: false,
    } as unknown as AppConfigService;
    const cos = {
      getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
    } as unknown as CosService;
    const resourceUrlService = new ResourceUrlService(cos);
    const revoker = new RefreshSessionRevoker();

    loggerWarn = vi.fn<() => void>();
    const logger = {
      warn: loggerWarn,
      info: vi.fn<() => void>(),
      error: vi.fn<() => void>(),
    } as unknown as AppLoggerService;

    usersService = new UsersService(testDb.db, revoker, new UsersMapper(resourceUrlService));
    service = new AuthService(
      testDb.db,
      revoker,
      usersService,
      new TokenService(config),
      new AuthMapper(resourceUrlService),
      config,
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

  const seedUser = async (overrides?: {
    readonly username?: string;
    readonly password?: string;
    readonly status?: Status;
  }) =>
    testDb.db.user.create({
      data: {
        username: overrides?.username ?? 'editor_one',
        nickname: '编辑一号',
        password: bcrypt.hashSync(overrides?.password ?? 'Password123', 4),
        role: Role.Normal,
        status: overrides?.status ?? Status.Enable,
      },
    });

  it('登录校验账号密码与禁用状态，成功时写入 RefreshSession 并签发 JWT', async () => {
    const user = await seedUser();

    const issued = await service.login(
      { username: 'editor_one', password: 'Password123' },
      { ipAddress: '127.0.0.1' },
    );
    expect(issued.response.accessToken.split('.')).toHaveLength(3);
    expect(issued.response.user.username).toBe('editor_one');
    expect(issued.refreshToken.length).toBeGreaterThan(20);
    expect(await testDb.db.refreshSession.count({ where: { user_id: user.id } })).toBe(1);

    await expect(
      service.login({ username: 'editor_one', password: 'WrongPassword1' }, {}),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS', status: 401 });

    await testDb.db.user.update({ where: { id: user.id }, data: { status: Status.Disable } });
    await expect(
      service.login({ username: 'editor_one', password: 'Password123' }, {}),
    ).rejects.toMatchObject({ code: 'USER_DISABLED', status: 403 });
  });

  it('刷新令牌轮换后重放旧令牌触发整条 family 链吊销', async () => {
    const user = await seedUser();
    const loginRes = await service.login({ username: 'editor_one', password: 'Password123' }, {});

    const rotated = await service.refresh(loginRes.refreshToken, {});
    expect(rotated.refreshToken).not.toBe(loginRes.refreshToken);

    await expect(service.refresh(loginRes.refreshToken, {})).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      status: 401,
    });
    expect(loggerWarn).toHaveBeenCalledTimes(1);

    const activeCount = await testDb.db.refreshSession.count({
      where: { user_id: user.id, revoked_at: null },
    });
    expect(activeCount).toBe(0);
    await expect(service.refresh(rotated.refreshToken, {})).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      status: 401,
    });
  });

  it('刷新令牌在用户被禁用时吊销整链并抛出 USER_DISABLED', async () => {
    const user = await seedUser();
    const loginRes = await service.login({ username: 'editor_one', password: 'Password123' }, {});

    await testDb.db.user.update({ where: { id: user.id }, data: { status: Status.Disable } });
    await expect(service.refresh(loginRes.refreshToken, {})).rejects.toMatchObject({
      code: 'USER_DISABLED',
      status: 403,
    });

    const activeCount = await testDb.db.refreshSession.count({
      where: { user_id: user.id, revoked_at: null },
    });
    expect(activeCount).toBe(0);
  });

  it('改密更新密码哈希并保留当前有效会话、吊销其余设备会话', async () => {
    const user = await seedUser();
    const deviceA = await service.login({ username: 'editor_one', password: 'Password123' }, {});
    const deviceB = await service.login({ username: 'editor_one', password: 'Password123' }, {});

    await service.changePassword(user.id, 'NewPass123', deviceA.refreshToken);

    await expect(service.refresh(deviceB.refreshToken, {})).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      status: 401,
    });
    await expect(service.refresh(deviceA.refreshToken, {})).resolves.toMatchObject({
      response: { user: { username: 'editor_one' } },
    });
    await expect(
      service.login({ username: 'editor_one', password: 'NewPass123' }, {}),
    ).resolves.toMatchObject({
      response: { user: { username: 'editor_one' } },
    });
  });

  it('登出幂等且清理任务物理删除超 7 天过期与超期吊销会话', async () => {
    const user = await seedUser();
    await expect(service.logout(undefined)).resolves.toBeUndefined();

    const oldDate = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    const futureDate = new Date(Date.now() + 24 * 60 * 60 * 1000);

    await testDb.db.refreshSession.createMany({
      data: [
        {
          id: randomUUID(),
          user_id: user.id,
          family_id: randomUUID(),
          token_hash: 'expired-old',
          expires_at: oldDate,
        },
        {
          id: randomUUID(),
          user_id: user.id,
          family_id: randomUUID(),
          token_hash: 'revoked-old',
          expires_at: futureDate,
          revoked_at: oldDate,
        },
        {
          id: randomUUID(),
          user_id: user.id,
          family_id: randomUUID(),
          token_hash: 'active-fresh',
          expires_at: futureDate,
        },
      ],
    });

    await expect(service.cleanExpiredRefreshSessions()).resolves.toBe(2);
    expect(await testDb.db.refreshSession.count()).toBe(1);
  });
});
