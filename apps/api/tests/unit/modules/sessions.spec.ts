import { randomUUID } from 'node:crypto';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { SessionsService } from '#modules/sessions/sessions.service.ts';
import { AccountStatus } from '@moelian/db';

import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

describe('SessionsService', () => {
  let testDb: PgliteTestDb;
  let service: SessionsService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    service = new SessionsService(testDb.db);
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  const seedAdmin = (username = 'session_owner') =>
    testDb.db.admin.create({
      data: {
        username,
        nickname: '会话测试员',
        password: 'unused-hash-placeholder',
        status: AccountStatus.Active,
      },
    });

  it('创建、按 tokenHash 查询及原子轮换会话，重复轮换同一会话返回 false', async () => {
    const admin = await seedAdmin();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 60_000);

    const created = await service.create({
      admin_id: admin.id,
      token_hash: 'hash-v1',
      expires_at: expiresAt,
      user_agent: 'vitest-agent',
      ip_address: '127.0.0.1',
    });

    const found = await service.findByTokenHash('hash-v1');
    expect(found).toMatchObject({
      id: created.id,
      admin_id: admin.id,
      family_id: created.family_id,
      user_agent: 'vitest-agent',
      ip_address: '127.0.0.1',
      revoked_at: null,
    });

    const rotatedFirst = await service.rotate({
      currentSessionId: created.id,
      admin_id: admin.id,
      family_id: created.family_id,
      token_hash: 'hash-v2',
      expires_at: new Date(now.getTime() + 120_000),
      now,
    });
    expect(rotatedFirst).toBe(true);

    const rotatedSecond = await service.rotate({
      currentSessionId: created.id,
      admin_id: admin.id,
      family_id: created.family_id,
      token_hash: 'hash-v3',
      expires_at: new Date(now.getTime() + 120_000),
      now,
    });
    expect(rotatedSecond).toBe(false);

    const oldSession = await service.findByTokenHash('hash-v1');
    const nextSession = await service.findByTokenHash('hash-v2');
    expect(oldSession?.revoked_at).not.toBeNull();
    expect(oldSession?.replaced_by_id).toBe(nextSession?.id);
    expect(await service.findByTokenHash('hash-v3')).toBeNull();
  });

  it('支持单条吊销、按 family 链吊销及事务内管理员级吊销（含保留当前会话）', async () => {
    const admin = await seedAdmin();
    const otherAdmin = await seedAdmin('other_owner');
    const now = new Date();
    const future = new Date(now.getTime() + 60_000);

    const familyId = randomUUID();
    const s1 = await service.create({
      admin_id: admin.id,
      family_id: familyId,
      token_hash: 'h-1',
      expires_at: future,
    });
    await service.create({
      admin_id: admin.id,
      family_id: familyId,
      token_hash: 'h-2',
      expires_at: future,
    });
    const s3 = await service.create({
      admin_id: admin.id,
      token_hash: 'h-3',
      expires_at: future,
    });
    await service.create({
      admin_id: admin.id,
      token_hash: 'h-4',
      expires_at: future,
    });
    const otherSession = await service.create({
      admin_id: otherAdmin.id,
      token_hash: 'h-other',
      expires_at: future,
    });

    await service.revokeById(s1.id, now);
    expect((await service.findByTokenHash('h-1'))?.revoked_at).not.toBeNull();
    expect((await service.findByTokenHash('h-2'))?.revoked_at).toBeNull();

    await service.revokeFamily(familyId, now);
    expect((await service.findByTokenHash('h-2'))?.revoked_at).not.toBeNull();
    expect((await service.findByTokenHash('h-3'))?.revoked_at).toBeNull();

    const revokedCount = await testDb.db.$transaction((tx) =>
      service.revokeAllForAdminInTx(tx, admin.id, now, s3.id),
    );
    expect(revokedCount).toBe(1);
    expect((await service.findByTokenHash('h-3'))?.revoked_at).toBeNull();
    expect((await service.findByTokenHash('h-4'))?.revoked_at).not.toBeNull();
    expect((await service.findByTokenHash('h-other'))?.revoked_at).toBeNull();
    expect(otherSession.id).toBeTruthy();
  });

  it('cleanExpired 物理删除超 7 天过期与超期吊销会话，保留活跃会话', async () => {
    const admin = await seedAdmin();
    const oldDate = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    const futureDate = new Date(Date.now() + 24 * 60 * 60 * 1000);

    await testDb.db.adminRefreshSession.createMany({
      data: [
        {
          id: randomUUID(),
          admin_id: admin.id,
          family_id: randomUUID(),
          token_hash: 'expired-old',
          expires_at: oldDate,
        },
        {
          id: randomUUID(),
          admin_id: admin.id,
          family_id: randomUUID(),
          token_hash: 'revoked-old',
          expires_at: futureDate,
          revoked_at: oldDate,
        },
        {
          id: randomUUID(),
          admin_id: admin.id,
          family_id: randomUUID(),
          token_hash: 'active-fresh',
          expires_at: futureDate,
        },
      ],
    });

    const runAt = new Date();
    await expect(service.cleanExpired(runAt)).resolves.toBe(2);
    // 相同 runAt 重复执行幂等，不产生副作用
    await expect(service.cleanExpired(runAt)).resolves.toBe(0);
    expect(await testDb.db.adminRefreshSession.count()).toBe(1);
    expect(await service.findByTokenHash('active-fresh')).not.toBeNull();
  });

  it('cleanExpired 按历史 runAt 计算确定性 7 天保留窗口且不误删边界之后记录', async () => {
    const admin = await seedAdmin('session_hist_owner');
    const runAt = new Date('2026-11-20T00:00:00.000Z');
    const beforeCutoff = new Date('2026-11-12T23:59:59.000Z');
    const atCutoff = new Date('2026-11-13T00:00:00.000Z');

    await testDb.db.adminRefreshSession.createMany({
      data: [
        {
          id: randomUUID(),
          admin_id: admin.id,
          family_id: randomUUID(),
          token_hash: 'hist-expired',
          expires_at: beforeCutoff,
        },
        {
          id: randomUUID(),
          admin_id: admin.id,
          family_id: randomUUID(),
          token_hash: 'hist-boundary',
          expires_at: atCutoff,
        },
      ],
    });

    await expect(service.cleanExpired(runAt)).resolves.toBe(1);
    await expect(service.cleanExpired(runAt)).resolves.toBe(0);
    expect(await service.findByTokenHash('hist-expired')).toBeNull();
    expect(await service.findByTokenHash('hist-boundary')).not.toBeNull();
  });
});
