import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { DAY_MS, formatSiteDate } from '@moelian/contracts/common';
import { WORK_ANALYTICS_EVENT_TYPES } from '@moelian/contracts/public';
import type { DbClient } from '@moelian/db';
import { AnalyticsGranularity, Prisma } from '@moelian/db';

import {
  buildRawKeywordRowsSql,
  buildRawStayRowsSql,
  buildRawWorkMetricRowsSql,
  HOUR_MS,
  resolvePreviousStatDay,
  resolvePreviousStatHour,
  resolvePreviousStatWeek,
  siteDayStartOf,
  siteWeekStartOf,
  WEEK_MS,
} from './analytics-rollup.helper.ts';
import type { RawTimeSlice } from './analytics-rollup.helper.ts';

export interface WorkHourlyMetricRefreshResult {
  statHour: Date;
  workCount: number;
}

export interface WorkDailyMetricRefreshResult {
  statDay: Date;
  statDate: string;
  workCount: number;
}

export interface WorkWeeklyMetricRefreshResult {
  statWeek: Date;
  statWeekDate: string;
  workCount: number;
}

const mergeHoursToSlices = (sortedHours: Array<Date>): Array<RawTimeSlice> => {
  const slices: Array<RawTimeSlice> = [];
  for (const hour of sortedHours) {
    const startMs = hour.getTime();
    const endMs = startMs + HOUR_MS;
    const prev = slices.at(-1);
    if (prev?.end?.getTime() === startMs) {
      prev.end = new Date(endMs);
    } else {
      slices.push({ start: new Date(startMs), end: new Date(endMs) });
    }
  }
  return slices;
};

const uniqueSortedDates = (timestamps: Iterable<number>): Array<Date> =>
  [...new Set(timestamps)].toSorted((a, b) => a - b).map((ms) => new Date(ms));

@Injectable()
export class AnalyticsMetricsService {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  /** 单事务幂等刷新前一整点小时全量统计快照，并联动修补跨小时延迟完读命中的历史桶。 */
  async refreshHourlyMetrics(runAt: Date): Promise<WorkHourlyMetricRefreshResult> {
    const statHour = resolvePreviousStatHour(runAt);
    const hourEnd = new Date(statHour.getTime() + HOUR_MS);

    const workCount = await this.db.$transaction(async (tx) => {
      const touchedHours = await this.findLateCompletedHoursInTx(tx, statHour, hourEnd);
      const targetHours = uniqueSortedDates([
        statHour.getTime(),
        ...touchedHours.map((hour) => hour.getTime()),
      ]);
      await this.materializeHoursInTx(tx, targetHours, runAt);

      if (touchedHours.length > 0) {
        const candidateDays = uniqueSortedDates(
          touchedHours.map((hour) => siteDayStartOf(hour).getTime()),
        );
        const existingDays = await this.filterExistingBucketsInTx(
          tx,
          AnalyticsGranularity.Day,
          candidateDays,
        );
        await this.rollupPeriodsInTx(
          tx,
          AnalyticsGranularity.Hour,
          AnalyticsGranularity.Day,
          existingDays,
          Prisma.sql`INTERVAL '1 day'`,
          runAt,
        );

        const candidateWeeks = uniqueSortedDates(
          touchedHours.map((hour) => siteWeekStartOf(hour).getTime()),
        );
        const existingWeeks = await this.filterExistingBucketsInTx(
          tx,
          AnalyticsGranularity.Week,
          candidateWeeks,
        );
        await this.rollupPeriodsInTx(
          tx,
          AnalyticsGranularity.Day,
          AnalyticsGranularity.Week,
          existingWeeks,
          Prisma.sql`INTERVAL '7 days'`,
          runAt,
        );
      }

      return tx.workHourlyMetric.count({ where: { stat_hour: statHour } });
    });

    return { statHour, workCount };
  }

  /** 单事务幂等汇总前一站点自然日（集合化补齐缺失整点小时桶，并在所属周已存在时级联刷新）。 */
  async refreshDailyMetrics(runAt: Date): Promise<WorkDailyMetricRefreshResult> {
    const statDay = resolvePreviousStatDay(runAt);
    const dayEnd = new Date(statDay.getTime() + DAY_MS);
    const statDate = formatSiteDate(statDay);

    const workCount = await this.db.$transaction(async (tx) => {
      await this.ensureHoursInRangeInTx(tx, statDay, dayEnd, runAt);
      await this.rollupPeriodsInTx(
        tx,
        AnalyticsGranularity.Hour,
        AnalyticsGranularity.Day,
        [statDay],
        Prisma.sql`INTERVAL '1 day'`,
        runAt,
      );

      const enclosingWeek = siteWeekStartOf(statDay);
      const existingWeeks = await this.filterExistingBucketsInTx(tx, AnalyticsGranularity.Week, [
        enclosingWeek,
      ]);
      await this.rollupPeriodsInTx(
        tx,
        AnalyticsGranularity.Day,
        AnalyticsGranularity.Week,
        existingWeeks,
        Prisma.sql`INTERVAL '7 days'`,
        runAt,
      );

      return this.countDistinctWorksInBucketInTx(tx, AnalyticsGranularity.Day, statDay);
    });

    return { statDay, statDate, workCount };
  }

  /** 单事务幂等汇总前一站点自然周（周一 00:00 起 7 天，集合化补齐缺失自然日与整点小时桶）。 */
  async refreshWeeklyMetrics(runAt: Date): Promise<WorkWeeklyMetricRefreshResult> {
    const statWeek = resolvePreviousStatWeek(runAt);
    const weekEnd = new Date(statWeek.getTime() + WEEK_MS);
    const statWeekDate = formatSiteDate(statWeek);

    const workCount = await this.db.$transaction(async (tx) => {
      const existingDays = await tx.analyticsRollupBucket.findMany({
        where: {
          granularity: AnalyticsGranularity.Day,
          bucket_start: { gte: statWeek, lt: weekEnd },
        },
        select: { bucket_start: true },
      });
      const existingDaySet = new Set(existingDays.map((row) => row.bucket_start.getTime()));
      const missingDays: Array<Date> = [];
      for (let dayMs = statWeek.getTime(); dayMs < weekEnd.getTime(); dayMs += DAY_MS) {
        if (!existingDaySet.has(dayMs)) {
          missingDays.push(new Date(dayMs));
        }
      }

      if (missingDays.length > 0) {
        await this.ensureHoursInRangeInTx(tx, statWeek, weekEnd, runAt);
        await this.rollupPeriodsInTx(
          tx,
          AnalyticsGranularity.Hour,
          AnalyticsGranularity.Day,
          missingDays,
          Prisma.sql`INTERVAL '1 day'`,
          runAt,
        );
      }

      await this.rollupPeriodsInTx(
        tx,
        AnalyticsGranularity.Day,
        AnalyticsGranularity.Week,
        [statWeek],
        Prisma.sql`INTERVAL '7 days'`,
        runAt,
      );

      return this.countDistinctWorksInBucketInTx(tx, AnalyticsGranularity.Week, statWeek);
    });

    return { statWeek, statWeekDate, workCount };
  }

  private async ensureHoursInRangeInTx(
    tx: Prisma.TransactionClient,
    rangeStart: Date,
    rangeEnd: Date,
    updatedAt: Date,
  ): Promise<void> {
    const existingHours = await tx.analyticsRollupBucket.findMany({
      where: {
        granularity: AnalyticsGranularity.Hour,
        bucket_start: { gte: rangeStart, lt: rangeEnd },
      },
      select: { bucket_start: true },
    });
    const existingHourSet = new Set(existingHours.map((row) => row.bucket_start.getTime()));
    const missingHours: Array<Date> = [];
    for (let hourMs = rangeStart.getTime(); hourMs < rangeEnd.getTime(); hourMs += HOUR_MS) {
      if (!existingHourSet.has(hourMs)) {
        missingHours.push(new Date(hourMs));
      }
    }
    await this.materializeHoursInTx(tx, missingHours, updatedAt);
  }

  private async filterExistingBucketsInTx(
    tx: Prisma.TransactionClient,
    granularity: AnalyticsGranularity,
    candidates: Array<Date>,
  ): Promise<Array<Date>> {
    if (candidates.length === 0) return [];
    const rows = await tx.analyticsRollupBucket.findMany({
      where: {
        granularity,
        bucket_start: { in: candidates },
      },
      orderBy: { bucket_start: 'asc' },
      select: { bucket_start: true },
    });
    return rows.map((row) => row.bucket_start);
  }

  private async countDistinctWorksInBucketInTx(
    tx: Prisma.TransactionClient,
    granularity: AnalyticsGranularity,
    bucketStart: Date,
  ): Promise<number> {
    const rows = await tx.$queryRaw<Array<{ count: number }>>(Prisma.sql`
      SELECT COUNT(DISTINCT "work_id")::integer AS count
      FROM "AnalyticsWorkMetric"
      WHERE "granularity" = ${granularity}::"AnalyticsGranularity"
        AND "bucket_start" = ${bucketStart}
    `);
    return rows[0]?.count ?? 0;
  }

  private async findLateCompletedHoursInTx(
    tx: Prisma.TransactionClient,
    statHour: Date,
    hourEnd: Date,
  ): Promise<Array<Date>> {
    const rows = await tx.$queryRaw<Array<{ touched_hour: Date }>>(Prisma.sql`
      SELECT DISTINCT date_trunc('hour', s.first_at) AS touched_hour
      FROM (
        SELECT DISTINCT
          c.reading_attempt_id,
          c.reading_session_id,
          c.work_id,
          c.chapter_id
        FROM "AnalyticsEvent" c
        WHERE c.received_at >= ${statHour}
          AND c.received_at < ${hourEnd}
          AND c.event_type = ${WORK_ANALYTICS_EVENT_TYPES.chapter_complete}
          AND c.reading_attempt_id IS NOT NULL
          AND c.reading_session_id IS NOT NULL
      ) late
      JOIN LATERAL (
        SELECT MIN(e.received_at) AS first_at
        FROM "AnalyticsEvent" e
        WHERE e.reading_attempt_id = late.reading_attempt_id
          AND e.reading_session_id = late.reading_session_id
          AND e.work_id = late.work_id
          AND e.chapter_id = late.chapter_id
          AND e.event_type = ${WORK_ANALYTICS_EVENT_TYPES.chapter}
      ) s ON s.first_at < ${statHour}
    `);
    return rows.map((row) => row.touched_hour);
  }

  private async materializeHoursInTx(
    tx: Prisma.TransactionClient,
    statHours: Array<Date>,
    updatedAt: Date,
  ): Promise<void> {
    if (statHours.length === 0) return;
    const slices = mergeHoursToSlices(statHours);

    await tx.analyticsWorkMetric.deleteMany({
      where: { granularity: AnalyticsGranularity.Hour, bucket_start: { in: statHours } },
    });
    await tx.analyticsStayMetric.deleteMany({
      where: { granularity: AnalyticsGranularity.Hour, bucket_start: { in: statHours } },
    });
    await tx.analyticsKeywordMetric.deleteMany({
      where: { granularity: AnalyticsGranularity.Hour, bucket_start: { in: statHours } },
    });
    await tx.workHourlyMetric.deleteMany({
      where: { stat_hour: { in: statHours } },
    });
    await tx.analyticsRollupBucket.deleteMany({
      where: { granularity: AnalyticsGranularity.Hour, bucket_start: { in: statHours } },
    });

    const workBranches = slices.map((slice) => buildRawWorkMetricRowsSql(slice));
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "AnalyticsWorkMetric" (
        "granularity",
        "bucket_start",
        "work_id",
        "chapter_id",
        "detail_views",
        "chapter_views",
        "chapter_completions",
        "reading_attempts",
        "completed_attempts",
        "share_clicks",
        "quote_clicks",
        "updated_at"
      )
      SELECT
        'Hour'::"AnalyticsGranularity",
        raw.bucket_time,
        raw.wid,
        raw.cid,
        raw.detail_views,
        raw.chapter_views,
        raw.chapter_completions,
        raw.reading_attempts,
        raw.completed_attempts,
        raw.share_clicks,
        raw.quote_clicks,
        ${updatedAt}
      FROM (${Prisma.join(workBranches, ' UNION ALL ')}) raw
    `);

    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "WorkHourlyMetric" (
        "stat_hour",
        "work_id",
        "detail_views",
        "chapter_views",
        "chapter_completions",
        "updated_at"
      )
      SELECT
        "bucket_start",
        "work_id",
        SUM("detail_views")::bigint,
        SUM("chapter_views")::bigint,
        SUM("chapter_completions")::bigint,
        ${updatedAt}
      FROM "AnalyticsWorkMetric"
      WHERE "granularity" = 'Hour'::"AnalyticsGranularity"
        AND "bucket_start" = ANY(${statHours}::timestamptz[])
      GROUP BY "bucket_start", "work_id"
      HAVING SUM("detail_views") > 0
          OR SUM("chapter_views") > 0
          OR SUM("chapter_completions") > 0
    `);

    const stayBranches = slices.map((slice) => buildRawStayRowsSql(slice));
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "AnalyticsStayMetric" (
        "granularity",
        "bucket_start",
        "visit_id",
        "duration_ms",
        "updated_at"
      )
      SELECT
        'Hour'::"AnalyticsGranularity",
        raw.bucket_time,
        raw.visit_id,
        raw.duration_ms,
        ${updatedAt}
      FROM (${Prisma.join(stayBranches, ' UNION ALL ')}) raw
    `);

    const keywordBranches = slices.map((slice) => buildRawKeywordRowsSql(slice));
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "AnalyticsKeywordMetric" (
        "granularity",
        "bucket_start",
        "norm_keyword",
        "display_keyword",
        "search_count",
        "updated_at"
      )
      SELECT
        'Hour'::"AnalyticsGranularity",
        raw.bucket_time,
        raw.norm_keyword,
        raw.display_keyword,
        raw.search_count,
        ${updatedAt}
      FROM (${Prisma.join(keywordBranches, ' UNION ALL ')}) raw
    `);

    await tx.analyticsRollupBucket.createMany({
      data: statHours.map((bucketStart) => ({
        granularity: AnalyticsGranularity.Hour,
        bucket_start: bucketStart,
        updated_at: updatedAt,
      })),
    });
  }

  private async rollupPeriodsInTx(
    tx: Prisma.TransactionClient,
    sourceGranularity: AnalyticsGranularity,
    targetGranularity: AnalyticsGranularity,
    periodStarts: Array<Date>,
    periodIntervalSql: Prisma.Sql,
    updatedAt: Date,
  ): Promise<void> {
    if (periodStarts.length === 0) return;

    await tx.analyticsWorkMetric.deleteMany({
      where: { granularity: targetGranularity, bucket_start: { in: periodStarts } },
    });
    await tx.analyticsStayMetric.deleteMany({
      where: { granularity: targetGranularity, bucket_start: { in: periodStarts } },
    });
    await tx.analyticsKeywordMetric.deleteMany({
      where: { granularity: targetGranularity, bucket_start: { in: periodStarts } },
    });
    await tx.analyticsRollupBucket.deleteMany({
      where: { granularity: targetGranularity, bucket_start: { in: periodStarts } },
    });

    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "AnalyticsWorkMetric" (
        "granularity",
        "bucket_start",
        "work_id",
        "chapter_id",
        "detail_views",
        "chapter_views",
        "chapter_completions",
        "reading_attempts",
        "completed_attempts",
        "share_clicks",
        "quote_clicks",
        "updated_at"
      )
      SELECT
        ${targetGranularity}::"AnalyticsGranularity",
        p.period_start,
        m."work_id",
        m."chapter_id",
        SUM(m."detail_views")::bigint,
        SUM(m."chapter_views")::bigint,
        SUM(m."chapter_completions")::bigint,
        SUM(m."reading_attempts")::bigint,
        SUM(m."completed_attempts")::bigint,
        SUM(m."share_clicks")::bigint,
        SUM(m."quote_clicks")::bigint,
        ${updatedAt}
      FROM unnest(${periodStarts}::timestamptz[]) AS p(period_start)
      JOIN "AnalyticsWorkMetric" m
        ON m."granularity" = ${sourceGranularity}::"AnalyticsGranularity"
       AND m."bucket_start" >= p.period_start
       AND m."bucket_start" < p.period_start + ${periodIntervalSql}
      GROUP BY p.period_start, m."work_id", m."chapter_id"
    `);

    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "AnalyticsStayMetric" (
        "granularity",
        "bucket_start",
        "visit_id",
        "duration_ms",
        "updated_at"
      )
      SELECT
        ${targetGranularity}::"AnalyticsGranularity",
        p.period_start,
        m."visit_id",
        SUM(m."duration_ms")::bigint,
        ${updatedAt}
      FROM unnest(${periodStarts}::timestamptz[]) AS p(period_start)
      JOIN "AnalyticsStayMetric" m
        ON m."granularity" = ${sourceGranularity}::"AnalyticsGranularity"
       AND m."bucket_start" >= p.period_start
       AND m."bucket_start" < p.period_start + ${periodIntervalSql}
      GROUP BY p.period_start, m."visit_id"
    `);

    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "AnalyticsKeywordMetric" (
        "granularity",
        "bucket_start",
        "norm_keyword",
        "display_keyword",
        "search_count",
        "updated_at"
      )
      SELECT
        ${targetGranularity}::"AnalyticsGranularity",
        p.period_start,
        m."norm_keyword",
        MIN(m."display_keyword"),
        SUM(m."search_count")::bigint,
        ${updatedAt}
      FROM unnest(${periodStarts}::timestamptz[]) AS p(period_start)
      JOIN "AnalyticsKeywordMetric" m
        ON m."granularity" = ${sourceGranularity}::"AnalyticsGranularity"
       AND m."bucket_start" >= p.period_start
       AND m."bucket_start" < p.period_start + ${periodIntervalSql}
      GROUP BY p.period_start, m."norm_keyword"
    `);

    await tx.analyticsRollupBucket.createMany({
      data: periodStarts.map((bucketStart) => ({
        granularity: targetGranularity,
        bucket_start: bucketStart,
        updated_at: updatedAt,
      })),
    });
  }
}
