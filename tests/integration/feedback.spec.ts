import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createFeedback, listFeedback } from '#server/repository/feedback';
import { cleanExpiredRateLimits, reserveRateLimit } from '#server/repository/rate-limit';
import { pagination } from '#server/utils/db';
import { PrismaClient } from '~~/generated/prisma/client';

const url = process.env.FEEDBACK_TEST_DATABASE_URL;
const safe =
  url && /^postgresql:\/\/[^@]*@127\.0\.0\.1:\d+\/moelian_feedback_test(?:\?|$)/.test(url);
if (url !== undefined && !safe) {
  throw new Error('FEEDBACK_TEST_DATABASE_URL 必须指向本机 moelian_feedback_test 测试库');
}

const connect = () =>
  new PrismaClient({
    adapter: new PrismaPg({
      connectionString: safe ? url : 'postgresql://invalid@127.0.0.1:1/moelian_feedback_test',
    }),
  });

// 两个独立连接池同时争用同一数据库，覆盖多个服务实例共享配额的行为。
describe.skipIf(!safe)('意见反馈 PostgreSQL 集成', () => {
  const db = connect();
  const otherDb = connect();
  let next = 0;

  beforeAll(async () => {
    vi.stubGlobal('useDB', () => (next++ % 2 === 0 ? db : otherDb));
    vi.stubGlobal('pagination', pagination);
    await Promise.all([db.$connect(), otherDb.$connect()]);
    await db.feedback.deleteMany();
    await db.requestRateLimit.deleteMany();
  });

  afterAll(async () => {
    await Promise.all([db.$disconnect(), otherDb.$disconnect()]);
    vi.unstubAllGlobals();
  });

  it('并发下共享额度，不同来源和业务分别计数，到期后恢复且可清理', async () => {
    const request = {
      scope: 'feedback',
      sourceKey: '192.0.2.1',
      windowSeconds: 60,
      maxRequests: 3,
    };
    const results = await Promise.all(Array.from({ length: 10 }, () => reserveRateLimit(request)));
    expect(results.filter((result) => result === null)).toHaveLength(3);
    for (const retry of results.filter((result) => result !== null)) {
      expect(retry).toBeGreaterThan(0);
      expect(retry).toBeLessThanOrEqual(60);
    }

    await expect(reserveRateLimit({ ...request, sourceKey: '192.0.2.2' })).resolves.toBeNull();
    await expect(
      reserveRateLimit({ ...request, scope: 'reader-classification' }),
    ).resolves.toBeNull();
    await db.requestRateLimit.update({
      where: { scope_source_key: { scope: request.scope, source_key: request.sourceKey } },
      data: { expires_at: new Date(0) },
    });
    await expect(reserveRateLimit({ ...request, maxRequests: 1 })).resolves.toBeNull();
    expect(await reserveRateLimit({ ...request, maxRequests: 1 })).toBeGreaterThan(0);

    await db.requestRateLimit.updateMany({
      where: { scope: 'feedback' },
      data: { expires_at: new Date(0) },
    });
    await expect(cleanExpiredRateLimits()).resolves.toBe(2);
    expect(await db.requestRateLimit.count()).toBe(1);
  });

  it('保留反馈全文并按时间及 ID 倒序稳定分页', async () => {
    await createFeedback({ content: '建议改善阅读体验' });
    await createFeedback({ content: '希望增加书架入口', contact: '12345' });
    await db.feedback.updateMany({ data: { created_at: new Date('2026-11-26T00:00:00Z') } });

    const latest = await listFeedback({ page: 1, limit: 1 });
    const earlier = await listFeedback({ page: 2, limit: 1 });
    expect(latest.total).toBe(2);
    expect(latest.list).toMatchObject([{ content: '希望增加书架入口', contact: '12345' }]);
    expect(earlier.list).toMatchObject([{ content: '建议改善阅读体验', contact: null }]);
  });
});
