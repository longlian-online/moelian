import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type {
  ContentType,
  RecommendationHotConfig,
  RecommendationScope,
} from '@moelian/contracts/common';
import { DAY_MS, SITE_TIME_ZONE } from '@moelian/contracts/common';
import type { DbClient } from '@moelian/db';
import { Prisma } from '@moelian/db';

/** 热度聚合查询输出行（供定时写入分类型热榜与后台试算预览复用）。 */
export interface HotWorkScoreRow {
  workId: number;
  contentType: ContentType;
  score: number;
}

export interface RecommendationEventBucketRow {
  bucket: string;
  recallSource: 'hot' | 'latest';
  impressions: number;
  clicks: number;
  chapterViews: number;
  chapterCompletions: number;
}

export interface RecommendationPositionRawRow {
  bucketKey: '1-6' | '7-12' | '13-24' | '25+';
  recallSource: 'hot' | 'latest';
  impressions: number;
  clicks: number;
}

export interface RecommendationTotalsRawRow {
  impressions: number;
  clicks: number;
  chapterViews: number;
  chapterCompletions: number;
}

interface RawHotWorkScoreRow {
  work_id: number;
  content_type: ContentType;
  score: number;
}

interface RawEventBucketRow {
  bucket: string;
  recall_source: 'hot' | 'latest';
  impressions: number;
  clicks: number;
  chapter_views: number;
  chapter_completions: number;
}

interface RawPositionRow {
  bucket_key: '1-6' | '7-12' | '13-24' | '25+';
  recall_source: 'hot' | 'latest';
  impressions: number;
  clicks: number;
}

interface RawTotalsRow {
  impressions: number;
  clicks: number;
  chapter_views: number;
  chapter_completions: number;
}

interface RawCountRow {
  count: number;
}

const scopeToContentType = (scope: RecommendationScope): ContentType | null => {
  if (scope === 'MANGA') return 'Manga';
  if (scope === 'NOVEL') return 'Novel';
  return null;
};

/** 推荐数据访问仓库：承载基于 WorkHourlyMetric 的多日滚动窗口与指数半衰期热度聚合 CTE。 */
@Injectable()
export class RecommendationsRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  /** 按距 runAt 的滚动 24 小时天桶（d = 0..windowDays-1）汇总 WorkHourlyMetric 并叠加指数半衰期计算作品热度分。 */
  async computeDecayedHotScores(options: {
    hotConfig: RecommendationHotConfig;
    runAt: Date;
    contentType?: ContentType;
  }): Promise<Array<HotWorkScoreRow>> {
    const { hotConfig, runAt, contentType } = options;
    // 采用滚动 windowDays * 24h 窗口与 24h 整天桶衰减偏移，避免每日 00:10 自然日切换瞬间出现空窗断崖。
    const windowStart = new Date(runAt.getTime() - hotConfig.windowDays * DAY_MS);

    const contentTypeClause = contentType
      ? Prisma.sql`AND w.content_type = ${contentType}::"ContentType"`
      : Prisma.empty;

    const rows = await this.db.$queryRaw<Array<RawHotWorkScoreRow>>(Prisma.sql`
      WITH daily_metrics AS (
        SELECT
          m.work_id,
          GREATEST(
            0,
            FLOOR(EXTRACT(EPOCH FROM (${runAt}::timestamptz - m.stat_hour)) / 86400.0)
          )::double precision AS day_offset,
          SUM(m.detail_views)::double precision AS detail_views,
          SUM(m.chapter_views)::double precision AS chapter_views,
          SUM(m.chapter_completions)::double precision AS chapter_completions
        FROM "WorkHourlyMetric" m
        WHERE m.stat_hour >= ${windowStart}
          AND m.stat_hour < ${runAt}
        GROUP BY m.work_id, day_offset
      )
      SELECT
        w.id::integer AS work_id,
        w.content_type AS content_type,
        SUM(
          (
            dm.detail_views * ${hotConfig.weights.detailView}::double precision
            + dm.chapter_views * ${hotConfig.weights.chapterView}::double precision
            + dm.chapter_completions * ${hotConfig.weights.chapterCompletion}::double precision
          ) * POWER(0.5::double precision, dm.day_offset / ${hotConfig.halfLifeDays}::double precision)
        )::double precision AS score
      FROM daily_metrics dm
      INNER JOIN "Work" w ON w.id = dm.work_id
      WHERE w.status = 'Published'
        AND w.deleted_at IS NULL
        AND w.submitter_id IS NULL
        ${contentTypeClause}
      GROUP BY w.id, w.content_type
      HAVING SUM(
        (
          dm.detail_views * ${hotConfig.weights.detailView}::double precision
          + dm.chapter_views * ${hotConfig.weights.chapterView}::double precision
          + dm.chapter_completions * ${hotConfig.weights.chapterCompletion}::double precision
        ) * POWER(0.5::double precision, dm.day_offset / ${hotConfig.halfLifeDays}::double precision)
      ) > 0
      ORDER BY score DESC, w.id DESC
    `);

    return rows.map((row) => ({
      workId: row.work_id,
      contentType: row.content_type,
      score: row.score,
    }));
  }

  /** 查询 RecommendationHourlyMetric 最新已物化小时水位（空库返回 null）。 */
  async findLatestMetricsBucketHour(): Promise<Date | null> {
    const [row] = await this.db.$queryRaw<Array<{ max_hour: Date | null }>>(Prisma.sql`
      SELECT MAX(bucket_hour) AS max_hour
      FROM "RecommendationHourlyMetric"
    `);
    return row?.max_hour ?? null;
  }

  /** 冷启动时查询最早一条推荐相关埋点时间，确定历史追平起点。 */
  async findEarliestRecommendationEventTime(before: Date): Promise<Date | null> {
    const [row] = await this.db.$queryRaw<Array<{ min_received_at: Date | null }>>(Prisma.sql`
      SELECT MIN(received_at) AS min_received_at
      FROM "AnalyticsEvent"
      WHERE received_at < ${before}
        AND event_type IN (
          'moelian.rec_impression',
          'moelian.rec_click',
          'chapter_view',
          'chapter_complete'
        )
    `);
    return row?.min_received_at ?? null;
  }

  /** 将 [start, end) 区间内的推荐埋点原子物化至 RecommendationHourlyMetric（幂等覆盖，单事务执行）。 */
  async materializeHourlyMetricsRange(
    start: Date,
    end: Date,
    updatedAt: Date,
  ): Promise<{ rowsWritten: number }> {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw(Prisma.sql`
        DELETE FROM "RecommendationHourlyMetric"
        WHERE bucket_hour >= ${start}
          AND bucket_hour < ${end}
      `);

      const inserted = await tx.$executeRaw(Prisma.sql`
        WITH attributed AS (
          SELECT
            DATE_TRUNC('hour', e.received_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC' AS bucket_hour,
            COALESCE(w.content_type::text, 'Unknown') AS content_type,
            e.event_type,
            CASE
              WHEN e.event_type IN ('moelian.rec_impression', 'moelian.rec_click')
                THEN e.properties->>'recallSource'
              ELSE e.properties->'attribution'->>'recallSource'
            END AS recall_source,
            CASE
              WHEN e.event_type IN ('moelian.rec_impression', 'moelian.rec_click')
                AND (e.properties->>'position') ~ '^[0-9]+$'
                THEN (e.properties->>'position')::integer
              WHEN (e.properties->'attribution'->>'position') ~ '^[0-9]+$'
                THEN (e.properties->'attribution'->>'position')::integer
              ELSE NULL
            END AS pos
          FROM "AnalyticsEvent" e
          LEFT JOIN "Work" w ON w.id = e.work_id
          WHERE e.received_at >= ${start}
            AND e.received_at < ${end}
            AND e.event_type IN (
              'moelian.rec_impression',
              'moelian.rec_click',
              'chapter_view',
              'chapter_complete'
            )
        )
        INSERT INTO "RecommendationHourlyMetric" (
          "bucket_hour",
          "content_type",
          "recall_source",
          "position_bucket",
          "impressions",
          "clicks",
          "chapter_views",
          "chapter_completions",
          "updated_at"
        )
        SELECT
          bucket_hour,
          content_type,
          recall_source,
          CASE
            WHEN pos IS NULL OR pos < 1 THEN 'unknown'
            WHEN pos <= 6 THEN '1-6'
            WHEN pos <= 12 THEN '7-12'
            WHEN pos <= 24 THEN '13-24'
            ELSE '25+'
          END AS position_bucket,
          COUNT(*) FILTER (WHERE event_type = 'moelian.rec_impression')::bigint AS impressions,
          COUNT(*) FILTER (WHERE event_type = 'moelian.rec_click')::bigint AS clicks,
          COUNT(*) FILTER (WHERE event_type = 'chapter_view')::bigint AS chapter_views,
          COUNT(*) FILTER (WHERE event_type = 'chapter_complete')::bigint AS chapter_completions,
          ${updatedAt} AS updated_at
        FROM attributed
        WHERE recall_source IN ('hot', 'latest', 'interest')
        GROUP BY bucket_hour, content_type, recall_source, position_bucket
      `);

      return { rowsWritten: inserted };
    });
  }

  /** 从 RecommendationHourlyMetric 预聚合表按时间桶与召回通道汇总推荐指标（零原始表扫描）。 */
  async queryRecommendationEventBuckets(options: {
    start: Date;
    end: Date;
    scope: RecommendationScope;
    granularity: 'hour' | 'day';
  }): Promise<Array<RecommendationEventBucketRow>> {
    const contentType = scopeToContentType(options.scope);
    const scopeClause = contentType
      ? Prisma.sql`AND m.content_type = ${contentType}`
      : Prisma.empty;
    const bucketFormat = options.granularity === 'hour' ? 'YYYY-MM-DD HH24:00' : 'YYYY-MM-DD';

    const rows = await this.db.$queryRaw<Array<RawEventBucketRow>>(Prisma.sql`
      SELECT
        TO_CHAR(m.bucket_hour AT TIME ZONE ${SITE_TIME_ZONE}, ${bucketFormat}) AS bucket,
        m.recall_source,
        SUM(m.impressions)::integer AS impressions,
        SUM(m.clicks)::integer AS clicks,
        SUM(m.chapter_views)::integer AS chapter_views,
        SUM(m.chapter_completions)::integer AS chapter_completions
      FROM "RecommendationHourlyMetric" m
      WHERE m.bucket_hour >= ${options.start}
        AND m.bucket_hour < ${options.end}
        AND m.recall_source IN ('hot', 'latest')
        ${scopeClause}
      GROUP BY bucket, m.recall_source
      ORDER BY bucket ASC, m.recall_source ASC
    `);

    return rows.map((row) => ({
      bucket: row.bucket,
      recallSource: row.recall_source,
      impressions: row.impressions,
      clicks: row.clicks,
      chapterViews: row.chapter_views,
      chapterCompletions: row.chapter_completions,
    }));
  }

  /** 从 RecommendationHourlyMetric 预聚合表按推荐顺位区间（1–6 / 7–12 / 13–24 / 25+）汇总各通道曝光与点击。 */
  async queryRecommendationPositionBuckets(options: {
    start: Date;
    end: Date;
    scope: RecommendationScope;
  }): Promise<Array<RecommendationPositionRawRow>> {
    const contentType = scopeToContentType(options.scope);
    const scopeClause = contentType
      ? Prisma.sql`AND m.content_type = ${contentType}`
      : Prisma.empty;

    const rows = await this.db.$queryRaw<Array<RawPositionRow>>(Prisma.sql`
      SELECT
        m.position_bucket AS bucket_key,
        m.recall_source,
        SUM(m.impressions)::integer AS impressions,
        SUM(m.clicks)::integer AS clicks
      FROM "RecommendationHourlyMetric" m
      WHERE m.bucket_hour >= ${options.start}
        AND m.bucket_hour < ${options.end}
        AND m.recall_source IN ('hot', 'latest')
        AND m.position_bucket IN ('1-6', '7-12', '13-24', '25+')
        ${scopeClause}
      GROUP BY m.position_bucket, m.recall_source
    `);

    return rows.map((row) => ({
      bucketKey: row.bucket_key,
      recallSource: row.recall_source,
      impressions: row.impressions,
      clicks: row.clicks,
    }));
  }

  /** 从 RecommendationHourlyMetric 预聚合表汇总对比周期内的推荐总指标，用于计算 KPI 环比变化。 */
  async queryRecommendationTotals(options: {
    start: Date;
    end: Date;
    scope: RecommendationScope;
  }): Promise<RecommendationTotalsRawRow> {
    const contentType = scopeToContentType(options.scope);
    const scopeClause = contentType
      ? Prisma.sql`AND m.content_type = ${contentType}`
      : Prisma.empty;

    const [row] = await this.db.$queryRaw<Array<RawTotalsRow>>(Prisma.sql`
      SELECT
        COALESCE(SUM(m.impressions), 0)::integer AS impressions,
        COALESCE(SUM(m.clicks), 0)::integer AS clicks,
        COALESCE(SUM(m.chapter_views), 0)::integer AS chapter_views,
        COALESCE(SUM(m.chapter_completions), 0)::integer AS chapter_completions
      FROM "RecommendationHourlyMetric" m
      WHERE m.bucket_hour >= ${options.start}
        AND m.bucket_hour < ${options.end}
        AND m.recall_source IN ('hot', 'latest')
        ${scopeClause}
    `);

    return {
      impressions: row?.impressions ?? 0,
      clicks: row?.clicks ?? 0,
      chapterViews: row?.chapter_views ?? 0,
      chapterCompletions: row?.chapter_completions ?? 0,
    };
  }

  /** 统计指定区间内读者主动标记「不感兴趣」的次数。 */
  async countRecommendationDismissals(options: {
    start: Date;
    end: Date;
    scope: RecommendationScope;
  }): Promise<number> {
    const contentType = scopeToContentType(options.scope);
    const joinClause = contentType
      ? Prisma.sql`INNER JOIN "Work" w ON w.id = re.work_id AND w.content_type = ${contentType}::"ContentType"`
      : Prisma.empty;

    const [row] = await this.db.$queryRaw<Array<RawCountRow>>(Prisma.sql`
      SELECT COUNT(*)::integer AS count
      FROM "RecommendationExclusion" re
      ${joinClause}
      WHERE re.reason = 'Dismissed'::"RecommendationExclusionReason"
        AND re.created_at >= ${options.start}
        AND re.created_at < ${options.end}
    `);
    return row?.count ?? 0;
  }
}
