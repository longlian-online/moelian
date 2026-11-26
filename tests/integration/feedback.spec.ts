import { randomUUID } from 'node:crypto';

import { PrismaPg } from '@prisma/adapter-pg';
import { createApp, defineEventHandler, getHeader, toWebHandler } from 'h3';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createFeedback, listFeedback } from '#server/repository/feedback';
import {
  cleanExpiredRateLimits,
  findRateLimitOverride,
  listRateLimitOverrides,
  reserveRateLimit,
  saveRateLimitOverride,
} from '#server/repository/rate-limit';
import { BusinessException } from '#server/types/business_exception';
import { pagination } from '#server/utils/db';
import { runIdempotentWrite } from '#server/utils/idempotent-write';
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
    vi.stubGlobal('getHeader', getHeader);
    await Promise.all([db.$connect(), otherDb.$connect()]);
    await db.feedback.deleteMany();
    await db.rateLimitOverride.deleteMany();
    await db.idempotentWrite.deleteMany();
    await db.requestRateLimit.deleteMany();
  });

  afterAll(async () => {
    await Promise.all([db.$disconnect(), otherDb.$disconnect()]);
    vi.unstubAllGlobals();
  });

  it('保存、更新和恢复接口规则，独立连接能立即读到变更', async () => {
    const scope = 'feedback';
    await expect(findRateLimitOverride(scope)).resolves.toBeNull();
    await saveRateLimitOverride(scope, { windowSeconds: 60, maxRequests: 2 });
    await saveRateLimitOverride(scope, { windowSeconds: 90, maxRequests: 4 });
    await expect(listRateLimitOverrides()).resolves.toContainEqual([
      scope,
      { windowSeconds: 90, maxRequests: 4 },
    ]);
    await saveRateLimitOverride(scope, null);
    await expect(findRateLimitOverride(scope)).resolves.toBeNull();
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

  it('并发重发只写入一条反馈，额度用尽后可重放成功结果', async () => {
    const key = randomUUID();
    const scope = 'feedback-idempotency';
    const sourceKey = '192.0.2.3';
    const handler = toWebHandler(
      createApp().use(
        defineEventHandler(async (event) => {
          const content = decodeURIComponent(getHeader(event, 'x-test-content') ?? '');
          try {
            return await runIdempotentWrite(event, scope, [content], async (tx) => {
              const remaining = await reserveRateLimit(
                { scope, sourceKey, windowSeconds: 60, maxRequests: 1 },
                tx,
              );
              if (remaining !== null) throw new Error('重复占用了额度');
              await createFeedback({ content }, tx);
              return null;
            });
          } catch (error) {
            if (!(error instanceof BusinessException)) throw error;
            return { code: error.code };
          }
        }),
      ),
    );
    const send = (content: string) =>
      handler(
        new Request('http://localhost/feedback', {
          method: 'POST',
          headers: { 'Idempotency-Key': key, 'X-Test-Content': encodeURIComponent(content) },
        }),
      );
    const content = '重复提交仅保存一次';
    const results = await Promise.all([send(content), send(content)]);
    expect(results.map((response) => response.status)).toEqual([204, 204]);
    expect((await send(content)).status).toBe(204);
    expect((await send('使用同一个请求 ID 提交不同内容')).status).toBe(409);
    expect(await db.feedback.count({ where: { content } })).toBe(1);
    expect(
      await db.requestRateLimit.findUnique({
        where: { scope_source_key: { scope, source_key: sourceKey } },
      }),
    ).toMatchObject({ request_count: 1 });
  });

  it('事务失败会退回额度，同一个请求 ID 可以重试', async () => {
    const key = randomUUID();
    const scope = 'feedback-retry';
    const sourceKey = '192.0.2.3';
    let fail = true;
    const handler = toWebHandler(
      createApp().use(
        defineEventHandler(async (event) => {
          try {
            return await runIdempotentWrite(event, scope, ['retry'], async (tx) => {
              const wait = await reserveRateLimit(
                { scope, sourceKey, windowSeconds: 60, maxRequests: 1 },
                tx,
              );
              if (wait !== null) throw new Error('配额未回滚');
              await createFeedback({ content: '失败后重试的反馈' }, tx);
              if (fail) throw new Error('保存后中断事务');
              return null;
            });
          } catch {
            return new Response(null, { status: 500 });
          }
        }),
      ),
    );
    const send = () =>
      handler(
        new Request('http://localhost/feedback', {
          method: 'POST',
          headers: { 'Idempotency-Key': key },
        }),
      );
    expect((await send()).status).toBe(500);
    fail = false;
    expect((await send()).status).toBe(204);
    expect(await db.feedback.count({ where: { content: '失败后重试的反馈' } })).toBe(1);
  });
});
