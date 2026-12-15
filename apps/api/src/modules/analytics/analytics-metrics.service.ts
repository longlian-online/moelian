import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { DAY_MS, formatSiteDate, SITE_TIME_ZONE } from '@moelian/contracts/common';
import { WORK_ANALYTICS_EVENT_TYPES } from '@moelian/contracts/public';
import type { DbClient } from '@moelian/db';
import { AnalyticsGranularity, Prisma } from '@moelian/db';

import {
  buildRawKeywordRowsSql,
  buildRawWorkMetricRowsSql,
  floorToUtcHour,
  HOUR_MS,
  resolvePreviousStatDay,
  resolvePreviousStatHour,
  resolvePreviousStatWeek,
  siteDayStartOf,
  siteWeekStartOf,
  WEEK_MS,
} from './analytics-rollup.helper.ts';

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

interface RollupWatermarks {
  lastHourEnd: Date | null;
  compactedDayEnd: Date | null;
  compactedWeekEnd: Date | null;
}

const maxDate = (a: Date | null, b: Date | null): Date | null => {
  if (!a) return b;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
};

@Injectable()
export class AnalyticsMetricsService {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  /** 单事务按水位连续推进整点小时预聚合，并级联修补跨边界延迟完读命中的历史时/日/周桶。 */
  async refreshHourlyMetrics(runAt: Date): Promise<WorkHourlyMetricRefreshResult> {
    const statHour = resolvePreviousStatHour(runAt);
    const hourEnd = new Date(statHour.getTime() + HOUR_MS);

    const workCount = await this.db.$transaction(async (tx) => {
      const watermarks = await this.loadWatermarksInTx(tx);
      await this.advanceHoursInTx(tx, watermarks, statHour, hourEnd, runAt);
      return tx.workHourlyMetric.count({ where: { stat_hour: statHour } });
    });

    return { statHour, workCount };
  }

  /** 单事务按水位将已完成站点自然日由 Hour 上卷落入 Day，保留全部 Hour 明细。 */
  async refreshDailyMetrics(runAt: Date): Promise<WorkDailyMetricRefreshResult> {
    const statDay = resolvePreviousStatDay(runAt);
    const todayStart = new Date(statDay.getTime() + DAY_MS);
    const statDate = formatSiteDate(statDay);

    const workCount = await this.db.$transaction(async (tx) => {
      const watermarks = await this.loadWatermarksInTx(tx);
      if (
        watermarks.lastHourEnd === null ||
        watermarks.lastHourEnd.getTime() < todayStart.getTime()
      ) {
        const lastDayHour = new Date(todayStart.getTime() - HOUR_MS);
        await this.advanceHoursInTx(tx, watermarks, lastDayHour, todayStart, runAt);
      }

      const catchupDayStart = await this.resolveDayCatchupStartInTx(
        tx,
        watermarks.compactedDayEnd,
        statDay,
        todayStart,
      );
      await this.rollupFromLowerInTx(tx, 'Day', catchupDayStart, todayStart, runAt);
      await this.cascadeCompactedWeeksInTx(
        tx,
        catchupDayStart,
        todayStart,
        watermarks.compactedWeekEnd,
        runAt,
      );

      return this.countDistinctWorksInBucketInTx(tx, AnalyticsGranularity.Day, statDay);
    });

    return { statDay, statDate, workCount };
  }

  /** 单事务按水位连续推进已完成站点自然周（周一 00:00 起 7 天），由 Day 上卷落入 Week。 */
  async refreshWeeklyMetrics(runAt: Date): Promise<WorkWeeklyMetricRefreshResult> {
    const statWeek = resolvePreviousStatWeek(runAt);
    const currentWeekStart = new Date(statWeek.getTime() + WEEK_MS);
    const statWeekDate = formatSiteDate(statWeek);

    const workCount = await this.db.$transaction(async (tx) => {
      const watermarks = await this.loadWatermarksInTx(tx);
      if (
        watermarks.lastHourEnd === null ||
        watermarks.lastHourEnd.getTime() < currentWeekStart.getTime()
      ) {
        const lastWeekHour = new Date(currentWeekStart.getTime() - HOUR_MS);
        await this.advanceHoursInTx(tx, watermarks, lastWeekHour, currentWeekStart, runAt);
      }

      if (
        watermarks.compactedDayEnd === null ||
        watermarks.compactedDayEnd.getTime() < currentWeekStart.getTime()
      ) {
        const lastWeekDay = new Date(currentWeekStart.getTime() - DAY_MS);
        const dayCatchupStart = await this.resolveDayCatchupStartInTx(
          tx,
          watermarks.compactedDayEnd,
          lastWeekDay,
          currentWeekStart,
        );
        await this.rollupFromLowerInTx(tx, 'Day', dayCatchupStart, currentWeekStart, runAt);
      }

      let catchupWeekStart = statWeek;
      if (watermarks.compactedWeekEnd !== null) {
        if (watermarks.compactedWeekEnd.getTime() < statWeek.getTime()) {
          catchupWeekStart = watermarks.compactedWeekEnd;
        }
      } else {
        const earliestDayStart = await this.findEarliestBucketBeforeInTx(
          tx,
          AnalyticsGranularity.Day,
          currentWeekStart,
        );
        if (earliestDayStart !== null) {
          const firstWeek = siteWeekStartOf(earliestDayStart);
          if (firstWeek.getTime() < statWeek.getTime()) {
            catchupWeekStart = firstWeek;
          }
        }
      }

      await this.rollupFromLowerInTx(tx, 'Week', catchupWeekStart, currentWeekStart, runAt);

      return this.countDistinctWorksInBucketInTx(tx, AnalyticsGranularity.Week, statWeek);
    });

    return { statWeek, statWeekDate, workCount };
  }

  private async advanceHoursInTx(
    tx: Prisma.TransactionClient,
    watermarks: RollupWatermarks,
    targetHourStart: Date,
    targetHourEnd: Date,
    updatedAt: Date,
  ): Promise<void> {
    let catchupStart = targetHourStart;
    if (watermarks.lastHourEnd !== null) {
      if (watermarks.lastHourEnd.getTime() < targetHourStart.getTime()) {
        catchupStart = watermarks.lastHourEnd;
      }
    } else {
      const earliestEventAt = await this.findEarliestEventBeforeInTx(tx, targetHourEnd);
      if (earliestEventAt !== null) {
        const firstHour = floorToUtcHour(earliestEventAt);
        if (firstHour.getTime() < targetHourStart.getTime()) {
          catchupStart = firstHour;
        }
      }
    }

    const touchedHours = await this.findLateCompletedHoursInTx(tx, catchupStart, targetHourEnd);
    await this.materializeHoursRangeInTx(tx, catchupStart, targetHourEnd, updatedAt);

    if (touchedHours.length > 0) {
      const touchedTimes = touchedHours.map((hour) => hour.getTime());
      const repairHourStart = new Date(Math.min(...touchedTimes));
      const repairHourEnd = new Date(Math.max(...touchedTimes) + HOUR_MS);
      await this.materializeHoursRangeInTx(tx, repairHourStart, repairHourEnd, updatedAt);
    }

    const { compactedDayEnd, compactedWeekEnd } = watermarks;
    if (compactedDayEnd !== null) {
      const compactedTouches = touchedHours.filter(
        (hour) => hour.getTime() < compactedDayEnd.getTime(),
      );
      if (catchupStart.getTime() < compactedDayEnd.getTime()) {
        compactedTouches.push(catchupStart);
        const replayLast = new Date(
          Math.min(targetHourEnd.getTime(), compactedDayEnd.getTime()) - HOUR_MS,
        );
        if (replayLast.getTime() >= catchupStart.getTime()) {
          compactedTouches.push(replayLast);
        }
      }

      if (compactedTouches.length > 0) {
        const dayStarts = compactedTouches.map((hour) => siteDayStartOf(hour).getTime());
        const repairDayStart = new Date(Math.min(...dayStarts));
        const repairDayEnd = new Date(
          Math.min(Math.max(...dayStarts) + DAY_MS, compactedDayEnd.getTime()),
        );
        await this.rollupFromLowerInTx(tx, 'Day', repairDayStart, repairDayEnd, updatedAt);
        await this.cascadeCompactedWeeksInTx(
          tx,
          repairDayStart,
          repairDayEnd,
          compactedWeekEnd,
          updatedAt,
        );
      }
    }
  }

  private async loadWatermarksInTx(tx: Prisma.TransactionClient): Promise<RollupWatermarks> {
    const rows = await tx.$queryRaw<
      Array<{
        max_hour_start: Date | null;
        max_day_start: Date | null;
        max_week_start: Date | null;
      }>
    >(Prisma.sql`
      SELECT
        GREATEST(
          (SELECT MAX("bucket_start") FROM "AnalyticsWorkMetric" WHERE "granularity" = 'Hour'),
          (SELECT MAX("bucket_start") FROM "AnalyticsKeywordMetric" WHERE "granularity" = 'Hour')
        ) AS max_hour_start,
        GREATEST(
          (SELECT MAX("bucket_start") FROM "AnalyticsWorkMetric" WHERE "granularity" = 'Day'),
          (SELECT MAX("bucket_start") FROM "AnalyticsKeywordMetric" WHERE "granularity" = 'Day')
        ) AS max_day_start,
        GREATEST(
          (SELECT MAX("bucket_start") FROM "AnalyticsWorkMetric" WHERE "granularity" = 'Week'),
          (SELECT MAX("bucket_start") FROM "AnalyticsKeywordMetric" WHERE "granularity" = 'Week')
        ) AS max_week_start
    `);
    const row = rows[0];
    const compactedWeekEnd = row?.max_week_start
      ? new Date(row.max_week_start.getTime() + WEEK_MS)
      : null;
    const rawDayEnd = row?.max_day_start ? new Date(row.max_day_start.getTime() + DAY_MS) : null;
    return {
      lastHourEnd: row?.max_hour_start ? new Date(row.max_hour_start.getTime() + HOUR_MS) : null,
      compactedDayEnd: maxDate(rawDayEnd, compactedWeekEnd),
      compactedWeekEnd,
    };
  }

  private async resolveDayCatchupStartInTx(
    tx: Prisma.TransactionClient,
    compactedDayEnd: Date | null,
    targetDay: Date,
    beforeEnd: Date,
  ): Promise<Date> {
    if (compactedDayEnd !== null) {
      return compactedDayEnd.getTime() < targetDay.getTime() ? compactedDayEnd : targetDay;
    }
    const earliestHour = await this.findEarliestBucketBeforeInTx(
      tx,
      AnalyticsGranularity.Hour,
      beforeEnd,
    );
    if (earliestHour !== null) {
      const firstDay = siteDayStartOf(earliestHour);
      if (firstDay.getTime() < targetDay.getTime()) {
        return firstDay;
      }
    }
    return targetDay;
  }

  private async findEarliestEventBeforeInTx(
    tx: Prisma.TransactionClient,
    beforeEnd: Date,
  ): Promise<Date | null> {
    const rows = await tx.$queryRaw<Array<{ min_at: Date | null }>>(Prisma.sql`
      SELECT MIN("received_at") AS min_at
      FROM "AnalyticsEvent"
      WHERE "received_at" < ${beforeEnd}
    `);
    return rows[0]?.min_at ?? null;
  }

  private async findEarliestBucketBeforeInTx(
    tx: Prisma.TransactionClient,
    granularity: AnalyticsGranularity,
    beforeEnd: Date,
  ): Promise<Date | null> {
    const rows = await tx.$queryRaw<Array<{ min_at: Date | null }>>(Prisma.sql`
      SELECT LEAST(
        (SELECT MIN("bucket_start") FROM "AnalyticsWorkMetric" WHERE "granularity" = ${granularity}::"AnalyticsGranularity" AND "bucket_start" < ${beforeEnd}),
        (SELECT MIN("bucket_start") FROM "AnalyticsKeywordMetric" WHERE "granularity" = ${granularity}::"AnalyticsGranularity" AND "bucket_start" < ${beforeEnd})
      ) AS min_at
    `);
    return rows[0]?.min_at ?? null;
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
    rangeStart: Date,
    rangeEnd: Date,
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
        WHERE c.received_at >= ${rangeStart}
          AND c.received_at < ${rangeEnd}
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
      ) s ON s.first_at < ${rangeStart}
    `);
    return rows.map((row) => row.touched_hour);
  }

  private async materializeHoursRangeInTx(
    tx: Prisma.TransactionClient,
    rangeStart: Date,
    rangeEnd: Date,
    updatedAt: Date,
  ): Promise<void> {
    if (rangeStart.getTime() >= rangeEnd.getTime()) return;

    await tx.analyticsWorkMetric.deleteMany({
      where: {
        granularity: AnalyticsGranularity.Hour,
        bucket_start: { gte: rangeStart, lt: rangeEnd },
      },
    });
    await tx.analyticsKeywordMetric.deleteMany({
      where: {
        granularity: AnalyticsGranularity.Hour,
        bucket_start: { gte: rangeStart, lt: rangeEnd },
      },
    });
    await tx.workHourlyMetric.deleteMany({
      where: { stat_hour: { gte: rangeStart, lt: rangeEnd } },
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
      FROM (${buildRawWorkMetricRowsSql(rangeStart, rangeEnd)}) raw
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
        AND "bucket_start" >= ${rangeStart}
        AND "bucket_start" < ${rangeEnd}
      GROUP BY "bucket_start", "work_id"
      HAVING SUM("detail_views") > 0
          OR SUM("chapter_views") > 0
          OR SUM("chapter_completions") > 0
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
        'Hour'::"AnalyticsGranularity",
        raw.bucket_time,
        raw.norm_keyword,
        raw.display_keyword,
        raw.search_count,
        ${updatedAt}
      FROM (${buildRawKeywordRowsSql(rangeStart, rangeEnd)}) raw
    `);
  }

  private async cascadeCompactedWeeksInTx(
    tx: Prisma.TransactionClient,
    dayRangeStart: Date,
    dayRangeEnd: Date,
    compactedWeekEnd: Date | null,
    updatedAt: Date,
  ): Promise<void> {
    if (compactedWeekEnd === null || dayRangeStart.getTime() >= compactedWeekEnd.getTime()) {
      return;
    }
    const clampedEnd =
      dayRangeEnd.getTime() < compactedWeekEnd.getTime() ? dayRangeEnd : compactedWeekEnd;
    const weekRangeStart = siteWeekStartOf(dayRangeStart);
    const lastTouchedDay = new Date(clampedEnd.getTime() - DAY_MS);
    const weekRangeEnd = new Date(siteWeekStartOf(lastTouchedDay).getTime() + WEEK_MS);
    await this.rollupFromLowerInTx(tx, 'Week', weekRangeStart, weekRangeEnd, updatedAt);
  }

  private async rollupFromLowerInTx(
    tx: Prisma.TransactionClient,
    target: 'Day' | 'Week',
    rangeStart: Date,
    rangeEnd: Date,
    updatedAt: Date,
  ): Promise<void> {
    if (rangeStart.getTime() >= rangeEnd.getTime()) return;

    const targetGranularity =
      target === 'Day' ? AnalyticsGranularity.Day : AnalyticsGranularity.Week;
    const sourceGranularity =
      target === 'Day' ? AnalyticsGranularity.Hour : AnalyticsGranularity.Day;
    const truncUnit = target === 'Day' ? Prisma.sql`'day'` : Prisma.sql`'week'`;

    await tx.analyticsWorkMetric.deleteMany({
      where: {
        granularity: targetGranularity,
        bucket_start: { gte: rangeStart, lt: rangeEnd },
      },
    });
    await tx.analyticsKeywordMetric.deleteMany({
      where: {
        granularity: targetGranularity,
        bucket_start: { gte: rangeStart, lt: rangeEnd },
      },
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
        date_trunc(${truncUnit}, m."bucket_start" AT TIME ZONE ${SITE_TIME_ZONE}) AT TIME ZONE ${SITE_TIME_ZONE},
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
      FROM "AnalyticsWorkMetric" m
      WHERE m."granularity" = ${sourceGranularity}::"AnalyticsGranularity"
        AND m."bucket_start" >= ${rangeStart}
        AND m."bucket_start" < ${rangeEnd}
      GROUP BY 2, 3, 4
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
        date_trunc(${truncUnit}, m."bucket_start" AT TIME ZONE ${SITE_TIME_ZONE}) AT TIME ZONE ${SITE_TIME_ZONE},
        m."norm_keyword",
        MIN(m."display_keyword"),
        SUM(m."search_count")::bigint,
        ${updatedAt}
      FROM "AnalyticsKeywordMetric" m
      WHERE m."granularity" = ${sourceGranularity}::"AnalyticsGranularity"
        AND m."bucket_start" >= ${rangeStart}
        AND m."bucket_start" < ${rangeEnd}
      GROUP BY 2, 3
    `);
  }
}
