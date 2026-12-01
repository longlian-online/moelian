import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

import { refreshWorkMetrics } from '#server/repository/work-metrics';
import { popularWorksForWeb } from '#server/repository/work-search';
import { beijingDayStart, DAY_MS, formatBeijingDate } from '#shared/beijingDate';
import { PrismaClient } from '~~/generated/prisma/client';

const url = process.env.WORK_METRICS_TEST_DATABASE_URL;
const localTestDatabase = /^postgresql:\/\/[^@]*@127\.0\.0\.1:\d+\/moelian_metrics_test(?:\?|$)/;

const refresh = (from: Date, to: Date, rebuild: boolean) =>
  refreshWorkMetrics({ start: from, end: to, rebuildDay: rebuild });

describe.skipIf(!url || !localTestDatabase.test(url))('作品汇总 PostgreSQL 集成', () => {
  const db = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: url ?? 'postgresql://invalid@127.0.0.1:1/moelian_metrics_test',
    }),
  });
  const today = beijingDayStart(formatBeijingDate(new Date()));
  const start = new Date(today.getTime() - DAY_MS);
  const lastHour = new Date(today.getTime() - 3_600_000);
  const earlier = new Date(start.getTime() + 60_000);
  beforeAll(() => vi.stubGlobal('useDB', () => db));
  afterAll(async () => {
    vi.unstubAllGlobals();
    await db.$disconnect();
  });

  const add = (workId: number, type: string, receivedAt: Date) =>
    db.$executeRaw`INSERT INTO "AnalyticsEvent" (event_id, event_type, work_id, received_at)
      VALUES (${crypto.randomUUID()}::uuid, ${type}, ${workId}, ${receivedAt.toISOString()}::timestamptz)`;

  test('小时重跑、昨日覆盖、跨午夜以及读完次数参与排名', async () => {
    const works = await Promise.all(
      ['甲', '乙'].map((title) =>
        db.work.create({
          data: {
            biz_no: crypto.randomUUID(),
            title,
            author: '测试',
            description: '测试',
            content_type: 'Manga',
            length_type: 'Short',
            status: 'Enable',
          },
        }),
      ),
    );
    const [first, second] = works;
    if (!first || !second) throw new Error('测试作品缺失');
    const ids = [first.id, second.id];
    try {
      await add(first.id, 'chapter_view', lastHour);
      await add(second.id, 'chapter_view', lastHour);
      await add(first.id, 'chapter_complete', lastHour);
      await add(first.id, 'chapter_complete', today);
      await add(second.id, 'work_detail_view', earlier);
      await Promise.all([refresh(lastHour, today, false), refresh(lastHour, today, false)]);

      const readDay = () => db.$queryRaw<
        Array<{
          work_id: number;
          chapter_views: bigint;
          chapter_completions: bigint;
          detail_views: bigint;
        }>
      >`SELECT work_id, chapter_views, chapter_completions, detail_views FROM "WorkMetricBucket"
        WHERE period_type = 'DAY' AND period_start = ${start.toISOString()}::timestamptz AND work_id IN (${first.id}, ${second.id})`;
      expect(await readDay()).toEqual(
        expect.arrayContaining([
          { work_id: first.id, chapter_views: 1n, chapter_completions: 1n, detail_views: 0n },
          { work_id: second.id, chapter_views: 1n, chapter_completions: 0n, detail_views: 0n },
        ]),
      );

      await refresh(start, today, true);
      expect(await readDay()).toEqual(
        expect.arrayContaining([
          { work_id: first.id, chapter_views: 1n, chapter_completions: 1n, detail_views: 0n },
          { work_id: second.id, chapter_views: 1n, chapter_completions: 0n, detail_views: 1n },
        ]),
      );
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(today.getTime() + 5 * 60_000));
      expect(
        (await popularWorksForWeb({ type: 'Manga', limit: 2 })).map((work) => work.id),
      ).toEqual(ids);

      // 重算空窗口时移除旧汇总，同一日较晚的事件留给下一自然日。
      await db.$executeRaw`DELETE FROM "AnalyticsEvent" WHERE work_id IN (${first.id}, ${second.id}) AND received_at < ${today.toISOString()}::timestamptz`;
      await refresh(start, today, true);
      expect(await readDay()).toEqual([]);
      expect(await db.analyticsEvent.count({ where: { work_id: first.id } })).toBe(1);
    } finally {
      vi.useRealTimers();
      await db.analyticsEvent.deleteMany({ where: { work_id: { in: ids } } });
      await refresh(start, today, true);
      await db.work.deleteMany({ where: { id: { in: ids } } });
    }
  });
});
