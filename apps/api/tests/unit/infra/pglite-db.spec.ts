import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { PgliteTestDb } from '../../helpers/pglite-db.ts';
import { createPgliteTestDb } from '../../helpers/pglite-db.ts';

describe('PGlite + Prisma 8 测试基座回归校验', () => {
  let testDb: PgliteTestDb;

  beforeAll(async () => {
    testDb = await createPgliteTestDb();
  }, 30_000);

  beforeEach(async () => {
    await testDb.reset();
  });

  afterAll(async () => {
    await testDb.close();
  });

  it('正确往返 JsonB、Timestamptz、交互事务并在 reset() 中清空 AnalyticsEvent 分区表', async () => {
    const receivedAt = new Date('2026-11-30T15:30:00.000Z');
    const created = await testDb.db.transaction(async (tx) =>
      tx.orm.public.AnalyticsEvent.create({
        event_id: '00000000-0000-4000-8000-0000000000aa',
        event_type: 'moelian.search_submit',
        properties: { keyword: '百合', page: 1 },
        received_at: receivedAt,
      }),
    );

    expect(created.id).toBeTypeOf('bigint');
    expect(created.properties).toEqual({ keyword: '百合', page: 1 });
    expect(created.received_at.toISOString()).toBe(receivedAt.toISOString());

    await testDb.reset();
    expect(
      (await testDb.db.orm.public.AnalyticsEvent.aggregate((a) => ({ count: a.count() }))).count,
    ).toBe(0);
  });
});
