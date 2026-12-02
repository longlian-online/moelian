import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ResourceType } from '@moelian/contracts/common';
import { Role, Status } from '@moelian/db';

import type { CosService } from '../../../src/infra/cos/cos.service.ts';
import { RefreshSessionRevoker } from '../../../src/infra/db/refresh-session-revoker.ts';
import { AppError } from '../../../src/infra/errors/app-error.ts';
import { ResourceUrlService } from '../../../src/modules/resources/resource-url.service.ts';
import { UsersMapper } from '../../../src/modules/users/users.mapper.ts';
import { UsersService } from '../../../src/modules/users/users.service.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

describe('UsersService', () => {
  let testDb: PgliteTestDb;
  let service: UsersService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    const cos = {
      getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
    };
    const mapper = new UsersMapper(new ResourceUrlService(cos as unknown as CosService));
    service = new UsersService(testDb.db, new RefreshSessionRevoker(), mapper);
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('后台列表直接通过 include 头像映射 avatarUrl，缺头像时回退默认地址', async () => {
    const avatar = await testDb.db.resource.create({
      data: {
        type: ResourceType.Avatar,
        key: 'Avatar/u3.png',
        name: 'u3',
        ext: 'png',
        size: 1024,
        status: Status.Enable,
        updated_at: new Date(),
      },
    });
    const withoutAvatar = await testDb.db.user.create({
      data: {
        username: 'editor_plain',
        nickname: '编辑一',
        password: 'hashed-password',
        role: Role.Normal,
        status: Status.Enable,
      },
    });
    const withAvatar = await testDb.db.user.create({
      data: {
        username: 'editor_avatar',
        nickname: '编辑二',
        password: 'hashed-password',
        avatar_id: avatar.id,
        role: Role.Normal,
        status: Status.Enable,
      },
    });

    const result = await service.listForAdmin({ page: 1, limit: 20 });

    expect(result.total).toBe(2);
    expect(result.items.map((item) => item.id)).toEqual([withAvatar.id, withoutAvatar.id]);
    expect(result.items[0]?.avatarUrl).toBe('https://cdn.example.com/Avatar/u3.png');
    expect(result.items[1]?.avatarUrl).toBe('https://cdn.example.com/Default/Avatar');
  });

  it('创建管理员返回一次性随机密码，用户名冲突抛出 USERNAME_CONFLICT', async () => {
    const created = await service.createForAdmin({ username: 'new_editor', role: Role.Normal });
    expect(created.id).toBeGreaterThan(0);
    expect(created.username).toBe('new_editor');
    expect(created.password).toHaveLength(6);

    await expect(
      service.createForAdmin({ username: 'new_editor', role: Role.Normal }),
    ).rejects.toMatchObject({
      code: 'USERNAME_CONFLICT',
      status: 409,
    });
  });

  it('禁止禁用、重置密码或删除内置 admin 账号，普通账号操作同步吊销其活跃会话', async () => {
    const adminUser = await testDb.db.user.create({
      data: {
        username: 'admin',
        nickname: '超级管理员',
        password: 'hashed-password',
        role: Role.SuperAdmin,
        status: Status.Enable,
      },
    });

    await expect(service.updateStatus(adminUser.id, Status.Disable)).rejects.toBeInstanceOf(
      AppError,
    );
    await expect(service.updateStatus(adminUser.id, Status.Disable)).rejects.toMatchObject({
      code: 'FORBIDDEN',
      status: 403,
    });
    await expect(service.resetPassword(adminUser.id)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(service.deleteUser(adminUser.id)).rejects.toMatchObject({ code: 'FORBIDDEN' });

    const normalUser = await testDb.db.user.create({
      data: {
        username: 'editor_one',
        nickname: '编辑一号',
        password: 'hashed-password',
        role: Role.Normal,
        status: Status.Enable,
      },
    });

    const seedSession = async () =>
      testDb.db.refreshSession.create({
        data: {
          id: randomUUID(),
          user_id: normalUser.id,
          family_id: randomUUID(),
          token_hash: randomUUID(),
          expires_at: new Date(Date.now() + 60_000),
        },
      });

    const session1 = await seedSession();
    await service.updateStatus(normalUser.id, Status.Disable);
    const updated1 = await testDb.db.refreshSession.findUnique({ where: { id: session1.id } });
    expect(updated1?.revoked_at).not.toBeNull();

    const session2 = await seedSession();
    const newPwd = await service.resetPassword(normalUser.id);
    expect(newPwd).toHaveLength(6);
    const updated2 = await testDb.db.refreshSession.findUnique({ where: { id: session2.id } });
    expect(updated2?.revoked_at).not.toBeNull();

    const session3 = await seedSession();
    await service.deleteUser(normalUser.id);
    const deletedUser = await testDb.db.user.findUnique({ where: { id: normalUser.id } });
    const updated3 = await testDb.db.refreshSession.findUnique({ where: { id: session3.id } });
    expect(deletedUser?.deleted_at).not.toBeNull();
    expect(updated3?.revoked_at).not.toBeNull();
  });

  it('目标用户不存在时抛出 NOT_FOUND', async () => {
    await expect(service.updateStatus(999_999, Status.Disable)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
  });
});
