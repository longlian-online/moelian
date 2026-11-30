import { describe, expect, it, vi } from 'vitest';

import { Role, Status } from '@moelian/db';

import type { CosService } from '../../../src/infra/cos/cos.service.ts';
import { AppDomainError } from '../../../src/infra/orpc/domain-error.ts';
import { ResourceUrlService } from '../../../src/modules/resources/resource-url.service.ts';
import { UsersMapper } from '../../../src/modules/users/users.mapper.ts';
import type {
  UsersRepository,
  UserWithAvatar,
} from '../../../src/modules/users/users.repository.ts';
import { UsersService } from '../../../src/modules/users/users.service.ts';

const createUserFixture = (overrides?: Partial<UserWithAvatar>): UserWithAvatar => ({
  id: 2,
  created_at: new Date('2026-11-01T00:00:00.000Z'),
  updated_at: null,
  deleted_at: null,
  username: 'editor_one',
  nickname: '编辑一号',
  password: '$2b$10$hashed-password-placeholder',
  avatar_id: null,
  status: Status.Enable,
  role: Role.Normal,
  Avatar: null,
  ...overrides,
});

const createServiceHarness = () => {
  const repository = {
    findActiveByIdWithAvatar: vi.fn<(id: number) => Promise<UserWithAvatar | null>>(),
    findActiveByUsernameWithAvatar: vi.fn<(username: string) => Promise<UserWithAvatar | null>>(),
    findByUsernameIncludingDeleted: vi.fn<(username: string) => Promise<UserWithAvatar | null>>(),
    listForAdmin:
      vi.fn<() => Promise<{ readonly items: Array<UserWithAvatar>; readonly total: number }>>(),
    create: vi.fn<() => Promise<UserWithAvatar>>(),
    updateStatusAndSyncSessions: vi.fn<() => Promise<void>>(),
    resetPasswordAndRevokeSessions: vi.fn<() => Promise<void>>(),
    softDeleteAndRevokeSessions: vi.fn<() => Promise<void>>(),
    updatePassword: vi.fn<() => Promise<void>>(),
  };

  const cos = {
    getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
  };

  const resourceUrlService = new ResourceUrlService(cos as unknown as CosService);
  const mapper = new UsersMapper(resourceUrlService);
  const service = new UsersService(repository as unknown as UsersRepository, mapper);
  return { service, repository, cos };
};

describe('UsersService', () => {
  it('后台列表直接通过 include 头像映射 avatarUrl，无额外资源查询', async () => {
    const { service, repository } = createServiceHarness();
    const withAvatar = createUserFixture({
      id: 3,
      Avatar: {
        id: 10,
        type: 'Avatar',
        key: 'Avatar/u3.png',
        name: 'u3',
        ext: 'png',
        size: 1024,
        created_at: new Date(),
        updated_at: new Date(),
        status: Status.Enable,
        cleanup_claimed_at: null,
      },
    });
    const withoutAvatar = createUserFixture({ id: 2, Avatar: null });
    repository.listForAdmin.mockResolvedValue({ items: [withAvatar, withoutAvatar], total: 2 });

    const result = await service.listForAdmin({ page: 1, limit: 20 });

    expect(result.total).toBe(2);
    expect(result.items).toHaveLength(2);
    expect(result.items[0]?.avatarUrl).toBe('https://cdn.example.com/Avatar/u3.png');
    expect(result.items[1]?.avatarUrl).toBe('https://cdn.example.com/Default/Avatar');
    expect(result.items[0]?.createdAt).toBe('2026-11-01T00:00:00.000Z');
  });

  it('创建管理员返回一次性随机密码，用户名冲突抛出 USERNAME_CONFLICT', async () => {
    const { service, repository } = createServiceHarness();
    repository.findByUsernameIncludingDeleted.mockResolvedValueOnce(null);
    repository.create.mockResolvedValueOnce(
      createUserFixture({ id: 9, username: 'new_editor', nickname: 'new_editor' }),
    );

    const created = await service.createForAdmin({ username: 'new_editor', role: Role.Normal });
    expect(created.id).toBe(9);
    expect(created.username).toBe('new_editor');
    expect(created.password).toHaveLength(6);

    repository.findByUsernameIncludingDeleted.mockResolvedValueOnce(
      createUserFixture({ username: 'new_editor' }),
    );
    await expect(
      service.createForAdmin({ username: 'new_editor', role: Role.Normal }),
    ).rejects.toMatchObject({
      code: 'USERNAME_CONFLICT',
      status: 409,
    });
  });

  it('禁止禁用、重置密码或删除内置 admin 账号，普通账号操作同步吊销会话', async () => {
    const { service, repository } = createServiceHarness();
    const adminUser = createUserFixture({ id: 1, username: 'admin', role: Role.SuperAdmin });
    repository.findActiveByIdWithAvatar.mockResolvedValue(adminUser);

    await expect(service.updateStatus(1, Status.Disable)).rejects.toBeInstanceOf(AppDomainError);
    await expect(service.updateStatus(1, Status.Disable)).rejects.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });
    await expect(service.resetPassword(1)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(service.deleteUser(1)).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const normalUser = createUserFixture({ id: 2, username: 'editor_one' });
    repository.findActiveByIdWithAvatar.mockResolvedValue(normalUser);
    repository.updateStatusAndSyncSessions.mockResolvedValue();
    repository.resetPasswordAndRevokeSessions.mockResolvedValue();
    repository.softDeleteAndRevokeSessions.mockResolvedValue();

    await service.updateStatus(2, Status.Disable);
    expect(repository.updateStatusAndSyncSessions).toHaveBeenCalledWith(
      2,
      Status.Disable,
      expect.any(Date),
    );

    const newPwd = await service.resetPassword(2);
    expect(newPwd).toHaveLength(6);
    expect(repository.resetPasswordAndRevokeSessions).toHaveBeenCalledTimes(1);

    await service.deleteUser(2);
    expect(repository.softDeleteAndRevokeSessions).toHaveBeenCalledWith(2, expect.any(Date));
  });

  it('目标用户不存在时抛出 NOT_FOUND', async () => {
    const { service, repository } = createServiceHarness();
    repository.findActiveByIdWithAvatar.mockResolvedValue(null);

    await expect(service.updateStatus(999, Status.Disable)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
  });
});
