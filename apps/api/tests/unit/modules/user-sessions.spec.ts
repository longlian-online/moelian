import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import {
  USER_SESSION_MAX_ACTIVE_PER_USER,
  USER_SESSION_TTL_SECONDS,
} from '#modules/sessions/sessions.constants.ts';
import { UserSessionsService } from '#modules/sessions/user-sessions.service.ts';
import { DAY_MS } from '@moelian/contracts/common';
import { AccountStatus } from '@moelian/db';

import { createFakeStorage } from '../../helpers/fake-storage.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';
import type { PgliteTestDb } from '../../helpers/pglite-db.ts';

describe('UserSessionsService', () => {
  let testDb: PgliteTestDb;
  let service: UserSessionsService;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
    service = new UserSessionsService(testDb.db, new ResourceUrlService(createFakeStorage()));
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  const seedUser = (overrides?: { status?: AccountStatus; deleted_at?: Date | null }) =>
    testDb.db.user.create({
      data: {
        nickname: '测试读者',
        email: 'reader@example.com',
        password_hash: 'hashed-password',
        status: overrides?.status ?? AccountStatus.Active,
        deleted_at: overrides?.deleted_at ?? null,
      },
    });

  it('创建会话支持吊销旧令牌并在超过单账号活跃上限时淘汰最旧会话', async () => {
    const user = await seedUser();
    const t0 = new Date('2026-12-16T00:00:00.000Z');

    const first = await service.createSession({ userId: user.id, now: t0 });
    expect(first.maxAgeSeconds).toBe(USER_SESSION_TTL_SECONDS);

    const second = await service.createSession({
      userId: user.id,
      previousRawToken: first.rawToken,
      now: new Date(t0.getTime() + 1_000),
    });

    await expect(
      service.verifySessionCookie(first.rawToken, new Date(t0.getTime() + 2_000)),
    ).resolves.toEqual({
      status: 'invalid',
    });
    await expect(
      service.verifySessionCookie(second.rawToken, new Date(t0.getTime() + 2_000)),
    ).resolves.toMatchObject({
      status: 'valid',
      user: { id: user.id, nickname: '测试读者', email: 'reader@example.com' },
    });

    for (let i = 0; i < USER_SESSION_MAX_ACTIVE_PER_USER + 2; i += 1) {
      await service.createSession({
        userId: user.id,
        now: new Date(t0.getTime() + (i + 10) * 1_000),
      });
    }

    const activeCount = await testDb.db.userSession.count({
      where: { user_id: user.id, revoked_at: null },
    });
    expect(activeCount).toBe(USER_SESSION_MAX_ACTIVE_PER_USER);
  });

  it('过半触发 7 天滑动续期，受 30 天绝对有效期上限约束并在超期/禁用/软删后失效', async () => {
    const user = await seedUser();
    const createdAt = new Date('2026-12-01T00:00:00.000Z');
    const issued = await service.createSession({ userId: user.id, now: createdAt });

    // 创建后仅 2 天，剩余 5 天 >= 3.5 天，不触发续期
    const earlyCheck = await service.verifySessionCookie(
      issued.rawToken,
      new Date(createdAt.getTime() + 2 * DAY_MS),
    );
    expect(earlyCheck).toEqual({
      status: 'valid',
      user: {
        id: user.id,
        nickname: '测试读者',
        email: 'reader@example.com',
        sessionId: issued.sessionId,
      },
    });

    // 推进至第 4 天，剩余 3 天 < 3.5 天，自动滑动续期 7 天
    const day4 = new Date(createdAt.getTime() + 4 * DAY_MS);
    const renewedCheck = await service.verifySessionCookie(issued.rawToken, day4);
    expect(renewedCheck).toMatchObject({
      status: 'valid',
      renewedMaxAgeSeconds: USER_SESSION_TTL_SECONDS,
    });

    // 手动将 created_at 回调至 28 天前、expires_at 置为 1 天后，校验续期受 30 天绝对上限截断为 2 天
    const day28 = new Date(createdAt.getTime() + 28 * DAY_MS);
    await testDb.db.userSession.update({
      where: { id: issued.sessionId },
      data: {
        created_at: createdAt,
        expires_at: new Date(day28.getTime() + DAY_MS),
      },
    });
    const cappedCheck = await service.verifySessionCookie(issued.rawToken, day28);
    expect(cappedCheck).toMatchObject({
      status: 'valid',
      renewedMaxAgeSeconds: 2 * 24 * 60 * 60,
    });

    // 满 30 天绝对上限后即使 expires_at 尚未过期也必须判定失效
    const day30 = new Date(createdAt.getTime() + 30 * DAY_MS + 1_000);
    await testDb.db.userSession.update({
      where: { id: issued.sessionId },
      data: { expires_at: new Date(day30.getTime() + DAY_MS) },
    });
    await expect(service.verifySessionCookie(issued.rawToken, day30)).resolves.toEqual({
      status: 'invalid',
    });

    // 账号被禁用或软删后立即失效
    const fresh = await service.createSession({ userId: user.id, now: createdAt });
    await testDb.db.user.update({
      where: { id: user.id },
      data: { status: AccountStatus.Disabled },
    });
    await expect(
      service.verifySessionCookie(fresh.rawToken, new Date(createdAt.getTime() + 1_000)),
    ).resolves.toEqual({ status: 'invalid' });
  });

  it('revokeById、revokeAllForUserInTx 与 cleanExpired(runAt) 按确定性时间清理', async () => {
    const user = await seedUser();
    const base = new Date('2026-12-01T00:00:00.000Z');
    const s1 = await service.createSession({ userId: user.id, now: base });
    const s2 = await service.createSession({ userId: user.id, now: base });

    await service.revokeById(s1.sessionId, user.id, base);
    expect(
      await testDb.db.userSession.findUnique({
        where: { id: s1.sessionId },
        select: { revoked_at: true },
      }),
    ).toEqual({ revoked_at: base });

    const revokedRest = await service.revokeAllForUserInTx(testDb.db, user.id, base);
    expect(revokedRest).toBe(1);
    expect(
      await testDb.db.userSession.findUnique({
        where: { id: s2.sessionId },
        select: { revoked_at: true },
      }),
    ).toEqual({ revoked_at: base });

    // 7 天保留期内不删除，超过 7 天后清理
    expect(await service.cleanExpired(new Date(base.getTime() + 6 * DAY_MS))).toBe(0);
    expect(await service.cleanExpired(new Date(base.getTime() + 8 * DAY_MS))).toBe(2);
    expect(await service.cleanExpired(new Date(base.getTime() + 8 * DAY_MS))).toBe(0);
  });
});
