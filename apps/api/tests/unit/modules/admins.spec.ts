import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppLoggerService } from '#infra/observability/logger.service.ts';
import type { ObjectStorageService } from '#infra/storage/object-storage.service.ts';
import { AdminsMapper } from '#modules/admins/admins.mapper.ts';
import { AdminsService } from '#modules/admins/admins.service.ts';
import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import { ResourcesService } from '#modules/resources/resources.service.ts';
import { SessionsService } from '#modules/sessions/sessions.service.ts';
import { PasswordSchema } from '@moelian/contracts/common';
import { AccountStatus, ResourceStatus, ResourceType } from '@moelian/db';

import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

describe('AdminsService', () => {
  let testDb: PgliteTestDb;
  let service: AdminsService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    const storage = {
      getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
      getPresignedUploadUrl: vi.fn<() => Promise<string>>(),
      deleteObject: vi.fn<() => Promise<void>>(),
      deleteDirectory: vi.fn<() => Promise<void>>(),
    } as unknown as ObjectStorageService;
    const logger = {
      info: vi.fn<() => void>(),
      warn: vi.fn<() => void>(),
    } as unknown as AppLoggerService;

    const resourceUrlService = new ResourceUrlService(storage);
    const resourcesService = new ResourcesService(testDb.db, storage, logger);
    const mapper = new AdminsMapper(resourceUrlService);
    service = new AdminsService(
      testDb.db,
      new SessionsService(testDb.db),
      resourcesService,
      mapper,
    );
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('后台列表返回可空 avatarUrl、支持 q 与 status 筛选，并创建 12 位合规随机密码', async () => {
    const avatar = await testDb.db.resource.create({
      data: {
        type: ResourceType.Avatar,
        key: 'Avatar/u3.png',
        size: 1024n,
        status: ResourceStatus.Active,
      },
    });
    const plain = await service.createForAdmin({ username: 'editor_plain' });
    expect(plain.nickname).toBe('editor_plain');
    expect(plain.password).toHaveLength(12);
    expect(PasswordSchema.safeParse(plain.password).success).toBe(true);

    const custom = await service.createForAdmin({
      username: 'editor_avatar',
      nickname: '编辑二号',
    });
    expect(custom.nickname).toBe('编辑二号');
    expect(PasswordSchema.safeParse(custom.password).success).toBe(true);
    await testDb.db.admin.update({
      where: { id: custom.id },
      data: { avatar_id: avatar.id },
    });

    await expect(service.createForAdmin({ username: 'editor_plain' })).rejects.toMatchObject({
      code: 'USERNAME_CONFLICT',
      status: 409,
    });

    const listAll = await service.listForAdmin({ page: 1, limit: 100 });
    expect(listAll.total).toBe(2);
    expect(listAll.items[0]?.avatarUrl).toBe('https://cdn.example.com/Avatar/u3.png');
    expect(listAll.items[1]?.avatarUrl).toBeNull();

    const filtered = await service.listForAdmin({
      page: 1,
      limit: 100,
      q: 'EDITOR_AVATAR',
      status: AccountStatus.Active,
    });
    expect(filtered.total).toBe(1);
    expect(filtered.items[0]?.id).toBe(custom.id);
  });

  it('支持修改昵称与个人资料（含头像交换、清除与类型校验）', async () => {
    const admin = await service.createForAdmin({ username: 'profile_owner' });
    await service.updateNickname(admin.id, '新昵称');
    expect((await testDb.db.admin.findUnique({ where: { id: admin.id } }))?.nickname).toBe(
      '新昵称',
    );

    const pendingAvatar = await testDb.db.resource.create({
      data: {
        type: ResourceType.Avatar,
        key: 'Avatar/p1.webp',
        size: 512n,
        status: ResourceStatus.Pending,
      },
    });
    const wrongTypeCover = await testDb.db.resource.create({
      data: {
        type: ResourceType.Cover,
        key: 'Cover/wrong.webp',
        size: 512n,
        status: ResourceStatus.Pending,
      },
    });

    await expect(
      testDb.db.$transaction((tx) =>
        service.updateProfileInTx(
          admin.id,
          null,
          { nickname: '错图', avatarId: wrongTypeCover.id },
          tx,
          new Date(),
        ),
      ),
    ).rejects.toMatchObject({ code: 'RESOURCE_INVALID', status: 400 });

    const updated = await testDb.db.$transaction((tx) =>
      service.updateProfileInTx(
        admin.id,
        null,
        { nickname: '带头像昵称', avatarId: pendingAvatar.id },
        tx,
        new Date(),
      ),
    );
    expect(updated.nickname).toBe('带头像昵称');
    expect(updated.avatar?.key).toBe('Avatar/p1.webp');
    expect((await testDb.db.resource.findUnique({ where: { id: pendingAvatar.id } }))?.status).toBe(
      ResourceStatus.Active,
    );

    const cleared = await testDb.db.$transaction((tx) =>
      service.updateProfileInTx(
        admin.id,
        pendingAvatar.id,
        { nickname: '无头像昵称', avatarId: null },
        tx,
        new Date(),
      ),
    );
    expect(cleared.avatar).toBeNull();
    expect((await testDb.db.resource.findUnique({ where: { id: pendingAvatar.id } }))?.status).toBe(
      ResourceStatus.Pending,
    );
  });

  it('严格执行自保护与末位 Active 保护，停用/重置/删除同步吊销会话并释放头像', async () => {
    const actor = await service.createForAdmin({ username: 'actor_admin' });
    const target = await service.createForAdmin({ username: 'target_admin' });

    const avatar = await testDb.db.resource.create({
      data: {
        type: ResourceType.Avatar,
        key: 'Avatar/target.webp',
        size: 512n,
        status: ResourceStatus.Active,
      },
    });
    await testDb.db.admin.update({ where: { id: target.id }, data: { avatar_id: avatar.id } });

    await expect(
      service.updateStatus(actor.id, AccountStatus.Disabled, actor.id),
    ).rejects.toMatchObject({ code: 'ADMIN_SELF_ACTION_FORBIDDEN', status: 403 });
    await expect(service.resetPassword(actor.id, actor.id)).rejects.toMatchObject({
      code: 'ADMIN_SELF_ACTION_FORBIDDEN',
      status: 403,
    });
    await expect(service.deleteAdmin(actor.id, actor.id)).rejects.toMatchObject({
      code: 'ADMIN_SELF_ACTION_FORBIDDEN',
      status: 403,
    });

    const seedSession = async (adminId: number) =>
      testDb.db.adminRefreshSession.create({
        data: {
          id: randomUUID(),
          admin_id: adminId,
          family_id: randomUUID(),
          token_hash: randomUUID(),
          expires_at: new Date(Date.now() + 60_000),
        },
      });

    const session1 = await seedSession(target.id);
    await service.updateStatus(target.id, AccountStatus.Disabled, actor.id);
    expect(
      (await testDb.db.adminRefreshSession.findUnique({ where: { id: session1.id } }))?.revoked_at,
    ).not.toBeNull();

    // 仅剩 actor 一名 Active 成员，由 target（即使已停用）尝试停用/删除 actor 必被末位保护拦截
    await expect(
      service.updateStatus(actor.id, AccountStatus.Disabled, target.id),
    ).rejects.toMatchObject({ code: 'LAST_ACTIVE_ADMIN_REQUIRED', status: 409 });
    await expect(service.deleteAdmin(actor.id, target.id)).rejects.toMatchObject({
      code: 'LAST_ACTIVE_ADMIN_REQUIRED',
      status: 409,
    });

    const session2 = await seedSession(target.id);
    const resetPwd = await service.resetPassword(target.id, actor.id);
    expect(resetPwd).toHaveLength(12);
    expect(PasswordSchema.safeParse(resetPwd).success).toBe(true);
    expect(
      (await testDb.db.adminRefreshSession.findUnique({ where: { id: session2.id } }))?.revoked_at,
    ).not.toBeNull();

    const session3 = await seedSession(target.id);
    await service.deleteAdmin(target.id, actor.id);
    const deletedTarget = await testDb.db.admin.findUnique({ where: { id: target.id } });
    expect(deletedTarget?.deleted_at).not.toBeNull();
    expect(deletedTarget?.status).toBe(AccountStatus.Disabled);
    expect(deletedTarget?.avatar_id).toBeNull();
    expect((await testDb.db.resource.findUnique({ where: { id: avatar.id } }))?.status).toBe(
      ResourceStatus.Pending,
    );
    expect(
      (await testDb.db.adminRefreshSession.findUnique({ where: { id: session3.id } }))?.revoked_at,
    ).not.toBeNull();

    // 软删后同名可重建（部分唯一索引生效）
    const recreated = await service.createForAdmin({ username: 'target_admin' });
    expect(recreated.id).not.toBe(target.id);
  });

  it('目标管理员不存在时抛出 NOT_FOUND', async () => {
    await expect(service.updateStatus(999_999, AccountStatus.Disabled, 1)).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
  });
});
