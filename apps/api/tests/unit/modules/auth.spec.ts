import bcrypt from 'bcrypt';
import { describe, expect, it, vi } from 'vitest';

import type { DbTransactionClient, RefreshSession } from '@moelian/db';
import { Role, Status } from '@moelian/db';

import type { AppConfigService } from '../../../src/infra/config/app-config.module.ts';
import { parseEnv } from '../../../src/infra/config/env.schema.ts';
import type { CosService } from '../../../src/infra/cos/cos.service.ts';
import type { AppLoggerService } from '../../../src/infra/observability/logger.service.ts';
import { AuthMapper } from '../../../src/modules/auth/auth.mapper.ts';
import type { AuthRepository } from '../../../src/modules/auth/auth.repository.ts';
import { AuthService } from '../../../src/modules/auth/auth.service.ts';
import { TokenService } from '../../../src/modules/auth/token.service.ts';
import { ResourceUrlService } from '../../../src/modules/resources/resource-url.service.ts';
import type { UsersService, UserWithAvatar } from '../../../src/modules/users/users.service.ts';

const TEST_ENV_CONFIG = parseEnv({
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://smoke:smoke@127.0.0.1:5432/moelian_api_test',
  JWT_SECRET: 'auth-unit-test-jwt-secret-at-least-32-characters',
});

const createSessionFixture = (overrides?: Partial<RefreshSession>): RefreshSession => ({
  id: '11111111-1111-4111-8111-111111111111',
  user_id: 2,
  family_id: '22222222-2222-4222-8222-222222222222',
  token_hash: 'hash-value',
  expires_at: new Date(Date.now() + 60_000),
  revoked_at: null,
  replaced_by_id: null,
  user_agent: 'vitest',
  ip_address: '127.0.0.1',
  created_at: new Date(),
  ...overrides,
});

const createUserFixture = (overrides?: Partial<UserWithAvatar>): UserWithAvatar => ({
  id: 2,
  created_at: new Date('2026-11-01T00:00:00.000Z'),
  updated_at: null,
  deleted_at: null,
  username: 'editor_one',
  nickname: '编辑一号',
  password: bcrypt.hashSync('Password123', 4),
  avatar_id: null,
  status: Status.Enable,
  role: Role.Normal,
  Avatar: null,
  ...overrides,
});

const createAuthHarness = () => {
  const usersService = {
    findActiveByUsernameWithAvatar: vi.fn<(username: string) => Promise<UserWithAvatar | null>>(),
    findActiveByIdWithAvatar: vi.fn<(id: number) => Promise<UserWithAvatar | null>>(),
    preparePasswordChange: vi.fn<(id: number, pwd: string) => Promise<string>>(),
    updatePasswordInTx:
      vi.fn<(id: number, hash: string, tx: DbTransactionClient) => Promise<void>>(),
  };

  const authRepository = {
    runTransaction: vi.fn<(fn: (tx: DbTransactionClient) => Promise<unknown>) => Promise<unknown>>(
      async (fn) => fn({} as DbTransactionClient),
    ),
    createSession: vi.fn<() => Promise<RefreshSession>>(),
    findByTokenHash: vi.fn<(hash: string) => Promise<RefreshSession | null>>(),
    rotateSessionAtomic: vi.fn<() => Promise<boolean>>(),
    revokeById: vi.fn<() => Promise<void>>(),
    revokeFamily: vi.fn<() => Promise<number>>(),
    revokeAllForUser: vi.fn<() => Promise<number>>(),
    deleteExpiredBefore: vi.fn<() => Promise<number>>(),
  };

  const config = {
    auth: TEST_ENV_CONFIG.auth,
    isProduction: false,
  } as unknown as AppConfigService;

  const cos = {
    getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
  } as unknown as CosService;

  const loggerMock = {
    warn: vi.fn<() => void>(),
    info: vi.fn<() => void>(),
    error: vi.fn<() => void>(),
  };

  const tokenService = new TokenService(config);
  const mapper = new AuthMapper(new ResourceUrlService(cos));
  const service = new AuthService(
    usersService as unknown as UsersService,
    authRepository as unknown as AuthRepository,
    tokenService,
    mapper,
    config,
    loggerMock as unknown as AppLoggerService,
  );

  return { service, usersService, authRepository, tokenService, logger: loggerMock };
};

describe('AuthService', () => {
  it('登录校验账号密码与禁用状态，成功时写入 RefreshSession 并签发 JWT', async () => {
    const { service, usersService, authRepository } = createAuthHarness();
    const user = createUserFixture();
    usersService.findActiveByUsernameWithAvatar.mockResolvedValue(user);
    authRepository.createSession.mockResolvedValue(createSessionFixture());

    const issued = await service.login(
      { username: 'editor_one', password: 'Password123' },
      { ipAddress: '127.0.0.1' },
    );

    expect(issued.response.accessToken.split('.')).toHaveLength(3);
    expect(issued.response.user.username).toBe('editor_one');
    expect(issued.refreshToken.length).toBeGreaterThan(20);
    expect(authRepository.createSession).toHaveBeenCalledTimes(1);

    await expect(
      service.login({ username: 'editor_one', password: 'WrongPassword1' }, {}),
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS', status: 401 });

    usersService.findActiveByUsernameWithAvatar.mockResolvedValue(
      createUserFixture({ status: Status.Disable }),
    );
    await expect(
      service.login({ username: 'editor_one', password: 'Password123' }, {}),
    ).rejects.toMatchObject({ code: 'USER_DISABLED', status: 403 });
  });

  it('刷新令牌命中已轮换记录时触发重放检测并吊销整条 family 链', async () => {
    const { service, authRepository, logger } = createAuthHarness();
    const revokedSession = createSessionFixture({
      revoked_at: new Date(),
      replaced_by_id: '33333333-3333-4333-8333-333333333333',
    });
    authRepository.findByTokenHash.mockResolvedValue(revokedSession);
    authRepository.revokeFamily.mockResolvedValue(2);

    await expect(service.refresh('reused-refresh-token', {})).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      status: 401,
    });
    expect(authRepository.revokeFamily).toHaveBeenCalledWith(
      revokedSession.family_id,
      expect.any(Date),
    );
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('刷新令牌在用户被禁用时吊销整链并抛出 USER_DISABLED', async () => {
    const { service, usersService, authRepository } = createAuthHarness();
    const activeSession = createSessionFixture();
    authRepository.findByTokenHash.mockResolvedValue(activeSession);
    usersService.findActiveByIdWithAvatar.mockResolvedValue(
      createUserFixture({ status: Status.Disable }),
    );
    authRepository.revokeFamily.mockResolvedValue(1);

    await expect(service.refresh('valid-token', {})).rejects.toMatchObject({
      code: 'USER_DISABLED',
      status: 403,
    });
    expect(authRepository.revokeFamily).toHaveBeenCalledWith(
      activeSession.family_id,
      expect.any(Date),
    );
  });

  it('改密在事务外计算哈希，事务内保存并保留当前有效会话、吊销其余会话', async () => {
    const { service, usersService, authRepository } = createAuthHarness();
    const currentSession = createSessionFixture({ id: 'keep-session-id', user_id: 2 });
    authRepository.findByTokenHash.mockResolvedValue(currentSession);
    usersService.preparePasswordChange.mockResolvedValue('hashed-new-pass');
    usersService.updatePasswordInTx.mockResolvedValue();
    authRepository.revokeAllForUser.mockResolvedValue(3);

    await service.changePassword(2, 'NewPass123', 'current-cookie-token');

    expect(usersService.preparePasswordChange).toHaveBeenCalledWith(2, 'NewPass123');
    expect(usersService.updatePasswordInTx).toHaveBeenCalledWith(
      2,
      'hashed-new-pass',
      expect.any(Object),
    );
    expect(authRepository.revokeAllForUser).toHaveBeenCalledWith(
      2,
      expect.any(Date),
      'keep-session-id',
      expect.any(Object),
    );
  });

  it('登出幂等且清理任务委托仓储删除过期与超期吊销会话', async () => {
    const { service, authRepository } = createAuthHarness();
    await service.logout(undefined);
    expect(authRepository.findByTokenHash).not.toHaveBeenCalled();

    authRepository.deleteExpiredBefore.mockResolvedValue(5);
    await expect(service.cleanExpiredRefreshSessions()).resolves.toBe(5);
  });
});
