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

  /** 按时间桶与召回通道聚合指定区间内的推荐曝光、点击及归因阅读/完读事件。 */
  async queryRecommendationEventBuckets(options: {
    start: Date;
    end: Date;
    scope: RecommendationScope;
    granularity: 'hour' | 'day';
  }): Promise<Array<RecommendationEventBucketRow>> {
    const contentType = scopeToContentType(options.scope);
    const joinClause = contentType
      ? Prisma.sql`INNER JOIN "Work" w ON w.id = e.work_id AND w.content_type = ${contentType}::"ContentType"`
      : Prisma.empty;
    const bucketFormat = options.granularity === 'hour' ? 'YYYY-MM-DD HH24:00' : 'YYYY-MM-DD';

    const rows = await this.db.$queryRaw<Array<RawEventBucketRow>>(Prisma.sql`
      WITH attributed AS (
        SELECT
          TO_CHAR(e.received_at AT TIME ZONE ${SITE_TIME_ZONE}, ${bucketFormat}) AS bucket,
          e.event_type,
          CASE
            WHEN e.event_type IN ('moelian.rec_impression', 'moelian.rec_click')
              THEN e.properties->>'recallSource'
            ELSE e.properties->'attribution'->>'recallSource'
          END AS recall_source
        FROM "AnalyticsEvent" e
        ${joinClause}
        WHERE e.received_at >= ${options.start}
          AND e.received_at < ${options.end}
          AND e.event_type IN (
            'moelian.rec_impression',
            'moelian.rec_click',
            'chapter_view',
            'chapter_complete'
          )
      )
      SELECT
        bucket,
        recall_source,
        COUNT(*) FILTER (WHERE event_type = 'moelian.rec_impression')::integer AS impressions,
        COUNT(*) FILTER (WHERE event_type = 'moelian.rec_click')::integer AS clicks,
        COUNT(*) FILTER (WHERE event_type = 'chapter_view')::integer AS chapter_views,
        COUNT(*) FILTER (WHERE event_type = 'chapter_complete')::integer AS chapter_completions
      FROM attributed
      WHERE recall_source IN ('hot', 'latest')
      GROUP BY bucket, recall_source
      ORDER BY bucket ASC, recall_source ASC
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

  /** 按推荐顺位区间（1–6 / 7–12 / 13–24 / 25+）统计各通道的曝光与点击，用于消除位置偏置。 */
  async queryRecommendationPositionBuckets(options: {
    start: Date;
    end: Date;
    scope: RecommendationScope;
  }): Promise<Array<RecommendationPositionRawRow>> {
    const contentType = scopeToContentType(options.scope);
    const joinClause = contentType
      ? Prisma.sql`INNER JOIN "Work" w ON w.id = e.work_id AND w.content_type = ${contentType}::"ContentType"`
      : Prisma.empty;

    const rows = await this.db.$queryRaw<Array<RawPositionRow>>(Prisma.sql`
      WITH positioned AS (
        SELECT
          e.event_type,
          e.properties->>'recallSource' AS recall_source,
          (e.properties->>'position')::integer AS pos
        FROM "AnalyticsEvent" e
        ${joinClause}
        WHERE e.received_at >= ${options.start}
          AND e.received_at < ${options.end}
          AND e.event_type IN ('moelian.rec_impression', 'moelian.rec_click')
          AND (e.properties->>'position') ~ '^[0-9]+$'
          AND (e.properties->>'recallSource') IN ('hot', 'latest')
      )
      SELECT
        CASE
          WHEN pos <= 6 THEN '1-6'
          WHEN pos <= 12 THEN '7-12'
          WHEN pos <= 24 THEN '13-24'
          ELSE '25+'
        END AS bucket_key,
        recall_source,
        COUNT(*) FILTER (WHERE event_type = 'moelian.rec_impression')::integer AS impressions,
        COUNT(*) FILTER (WHERE event_type = 'moelian.rec_click')::integer AS clicks
      FROM positioned
      WHERE pos >= 1
      GROUP BY bucket_key, recall_source
    `);

    return rows.map((row) => ({
      bucketKey: row.bucket_key,
      recallSource: row.recall_source,
      impressions: row.impressions,
      clicks: row.clicks,
    }));
  }

  /** 汇总对比周期内的推荐总曝光、总点击与归因阅读量，用于计算 KPI 环比变化。 */
  async queryRecommendationTotals(options: {
    start: Date;
    end: Date;
    scope: RecommendationScope;
  }): Promise<RecommendationTotalsRawRow> {
    const contentType = scopeToContentType(options.scope);
    const joinClause = contentType
      ? Prisma.sql`INNER JOIN "Work" w ON w.id = e.work_id AND w.content_type = ${contentType}::"ContentType"`
      : Prisma.empty;

    const [row] = await this.db.$queryRaw<Array<RawTotalsRow>>(Prisma.sql`
      WITH attributed AS (
        SELECT
          e.event_type,
          CASE
            WHEN e.event_type IN ('moelian.rec_impression', 'moelian.rec_click')
              THEN e.properties->>'recallSource'
            ELSE e.properties->'attribution'->>'recallSource'
          END AS recall_source
        FROM "AnalyticsEvent" e
        ${joinClause}
        WHERE e.received_at >= ${options.start}
          AND e.received_at < ${options.end}
          AND e.event_type IN (
            'moelian.rec_impression',
            'moelian.rec_click',
            'chapter_view',
            'chapter_complete'
          )
      )
      SELECT
        COUNT(*) FILTER (WHERE event_type = 'moelian.rec_impression')::integer AS impressions,
        COUNT(*) FILTER (WHERE event_type = 'moelian.rec_click')::integer AS clicks,
        COUNT(*) FILTER (WHERE event_type = 'chapter_view')::integer AS chapter_views,
        COUNT(*) FILTER (WHERE event_type = 'chapter_complete')::integer AS chapter_completions
      FROM attributed
      WHERE recall_source IN ('hot', 'latest')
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
