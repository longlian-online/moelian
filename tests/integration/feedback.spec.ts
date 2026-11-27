import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createFeedback, listFeedback } from '#server/repository/feedback';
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

describe.skipIf(!safe)('意见反馈 PostgreSQL 集成', () => {
  const db = connect();

  beforeAll(async () => {
    vi.stubGlobal('useDB', () => db);
    vi.stubGlobal('pagination', pagination);
    await db.$connect();
    await db.feedback.deleteMany();
  });

  afterAll(async () => {
    await db.$disconnect();
    vi.unstubAllGlobals();
  });

  it('保留反馈全文并按 ID 倒序稳定分页', async () => {
    await createFeedback({ content: '建议改善阅读体验' });
    await createFeedback({ content: '希望增加书架入口', contact: '12345' });

    const latest = await listFeedback({ page: 1, limit: 1 });
    const earlier = await listFeedback({ page: 2, limit: 1 });
    expect(latest.total).toBe(2);
    expect(latest.list).toMatchObject([{ content: '希望增加书架入口', contact: '12345' }]);
    expect(earlier.list).toMatchObject([{ content: '建议改善阅读体验', contact: null }]);
  });
});
