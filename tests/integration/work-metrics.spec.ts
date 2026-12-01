import { PrismaPg } from '@prisma/adapter-pg';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

import { refreshWorkMetrics } from '#server/repository/work-metrics';
import { popularWorksForWeb } from '#server/repository/work-search';
import { beijingDayStart, DAY_MS, formatBeijingDate } from '#shared/beijingDate';
import { PrismaClient } from '~~/generated/prisma/client';

const url = process.env.WORK_METRICS_TEST_DATABASE_URL;
const localTestDatabase =
  /^postgresql:\/\/[^@\s/?#]*@127\.0\.0\.1:\d+\/moelian_metrics_test(?:\?schema=public)?$/;

const refresh = (from: Date, to: Date, rebuild: boolean) =>
  refreshWorkMetrics({ start: from, end: to, rebuildDay: rebuild });

if (url !== undefined && !localTestDatabase.test(url)) {
  throw new Error('WORK_METRICS_TEST_DATABASE_URL 必须指向 127.0.0.1 上的 moelian_metrics_test');
}

describe.skipIf(url === undefined)('作品汇总 PostgreSQL 集成', () => {
  const db = new PrismaClient({
    adapter: new PrismaPg({
      connectionString: url ?? 'postgresql://invalid@127.0.0.1:1/moelian_metrics_test',
    }),
  });
  const today = beijingDayStart(formatBeijingDate(new Date()));
  const start = new Date(today.getTime() - DAY_MS);
  const lastHour = new Date(today.getTime() - 3_600_000);
  const earlier = new Date(start.getTime() + 60_000);
  beforeAll(async () => {
    // 热榜按全库排名，清除上次中断后可能留下的测试数据。
    await db.$transaction([
      db.analyticsEvent.deleteMany(),
      db.workMetricBucket.deleteMany(),
      db.work.deleteMany(),
    ]);
    vi.stubGlobal('useDB', () => db);
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    await db.$disconnect();
  });

  const add = (workId: number, type: string, receivedAt: Date) =>
    db.$executeRaw`INSERT INTO "AnalyticsEvent" (event_id, event_type, work_id, received_at)
      VALUES (${crypto.randomUUID()}::uuid, ${type}, ${workId}, ${receivedAt.toISOString()}::timestamptz)`;

  test('清理超过 72 小时的小时桶并保留同日历史汇总', async () => {
    const oldDay = new Date(today.getTime() - 4 * DAY_MS);
    const workId = -1;
    try {
      await add(workId, 'chapter_view', oldDay);
      await refresh(oldDay, new Date(oldDay.getTime() + DAY_MS), true);
      expect(
        await db.workMetricBucket.findMany({
          where: { work_id: workId },
          select: { period_type: true, chapter_views: true },
        }),
      ).toEqual([{ period_type: 'DAY', chapter_views: 1n }]);
    } finally {
      await db.analyticsEvent.deleteMany({ where: { work_id: workId } });
      await db.workMetricBucket.deleteMany({ where: { work_id: workId } });
    }
  });

  test('23:00 的小时桶和午夜事件分别归入两个自然日', async () => {
    const workId = -2;
    const previousDay = new Date(start.getTime() - DAY_MS);
    const previousLastHour = new Date(start.getTime() - 3_600_000);
    try {
      await add(workId, 'chapter_view', new Date(start.getTime() - 1));
      await add(workId, 'chapter_complete', start);
      await refresh(previousLastHour, start, false);
      await refresh(start, new Date(start.getTime() + 3_600_000), false);
      const rows = await db.$queryRaw<
        Array<{
          period_type: string;
          period_start_epoch: bigint;
          chapter_views: bigint;
          chapter_completions: bigint;
        }>
      >`SELECT period_type, extract(epoch FROM period_start)::bigint AS period_start_epoch,
                chapter_views, chapter_completions
        FROM "WorkMetricBucket" WHERE work_id = ${workId} ORDER BY period_type, period_start`;
      expect(rows).toEqual([
        {
          period_type: 'HOUR',
          period_start_epoch: BigInt(previousLastHour.getTime() / 1000),
          chapter_views: 1n,
          chapter_completions: 0n,
        },
        {
          period_type: 'HOUR',
          period_start_epoch: BigInt(start.getTime() / 1000),
          chapter_views: 0n,
          chapter_completions: 1n,
        },
        {
          period_type: 'DAY',
          period_start_epoch: BigInt(previousDay.getTime() / 1000),
          chapter_views: 1n,
          chapter_completions: 0n,
        },
        {
          period_type: 'DAY',
          period_start_epoch: BigInt(start.getTime() / 1000),
          chapter_views: 0n,
          chapter_completions: 1n,
        },
      ]);
    } finally {
      await db.analyticsEvent.deleteMany({ where: { work_id: workId } });
      await db.workMetricBucket.deleteMany({ where: { work_id: workId } });
    }
  });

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
