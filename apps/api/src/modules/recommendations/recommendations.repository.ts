import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type { RecommendationPositionBucket } from '@moelian/contracts/admin';
import { RECOMMENDATION_POSITION_BUCKETS } from '@moelian/contracts/admin';
import type {
  ActiveRecallSource,
  RecommendationHotConfig,
  RecommendationScope,
} from '@moelian/contracts/common';
import {
  ACTIVE_RECALL_SOURCES,
  ContentType,
  DAY_MS,
  SITE_TIME_ZONE,
} from '@moelian/contracts/common';
import {
  RECOMMENDATION_ANALYTICS_EVENT_CODES,
  WORK_ANALYTICS_EVENT_TYPES,
} from '@moelian/contracts/public';
import type { DbClient } from '@moelian/db';
import { and, EMPTY_SQL, pgDateParam, sqlFragment } from '@moelian/db';

const RECOMMENDATION_METRIC_EVENT_TYPES: ReadonlyArray<string> = [
  ...RECOMMENDATION_ANALYTICS_EVENT_CODES,
  WORK_ANALYTICS_EVENT_TYPES.chapter,
  WORK_ANALYTICS_EVENT_TYPES.chapter_complete,
];

const ACTIVE_RECALL_SOURCE_LIST: Array<ActiveRecallSource> = [...ACTIVE_RECALL_SOURCES];
const POSITION_BUCKET_LIST: Array<RecommendationPositionBucket> = [
  ...RECOMMENDATION_POSITION_BUCKETS,
];

/** 热度聚合查询输出行（供定时写入分类型热榜与后台试算预览复用）。 */
export interface HotWorkScoreRow {
  workId: number;
  contentType: ContentType;
  score: number;
}

export interface RecommendationEventBucketRow {
  bucket: string;
  recallSource: ActiveRecallSource;
  impressions: number;
  clicks: number;
  chapterViews: number;
  chapterCompletions: number;
}

export interface RecommendationPositionRawRow {
  bucketKey: RecommendationPositionBucket;
  recallSource: ActiveRecallSource;
  impressions: number;
  clicks: number;
}

export interface RecommendationTotalsRawRow {
  impressions: number;
  clicks: number;
  chapterViews: number;
  chapterCompletions: number;
}

const toRecallSource = (value: string): ActiveRecallSource => (value === 'hot' ? 'hot' : 'latest');

const isPositionBucket = (value: string): value is RecommendationPositionBucket =>
  POSITION_BUCKET_LIST.some((bucket) => bucket === value);

const toPositionBucketKey = (value: string): RecommendationPositionBucket =>
  isPositionBucket(value) ? value : '25+';

const scopeToContentType = (scope: RecommendationScope): ContentType | null => {
  if (scope === 'MANGA') return ContentType.Manga;
  if (scope === 'NOVEL') return ContentType.Novel;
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
      ? sqlFragment`AND w.content_type = ${contentType}::"ContentType"`
      : EMPTY_SQL;
    const runAtParam = pgDateParam(runAt);
    const windowStartParam = pgDateParam(windowStart);

    const plan = this.db.raw.sql`
      WITH daily_metrics AS (
        SELECT
          m.work_id,
          GREATEST(
            0,
            FLOOR(EXTRACT(EPOCH FROM (${runAtParam} - m.stat_hour)) / 86400.0)
          )::double precision AS day_offset,
          SUM(m.detail_views)::double precision AS detail_views,
          SUM(m.chapter_views)::double precision AS chapter_views,
          SUM(m.chapter_completions)::double precision AS chapter_completions
        FROM "WorkHourlyMetric" m
        WHERE m.stat_hour >= ${windowStartParam}
          AND m.stat_hour < ${runAtParam}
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
    `
      .returnsRow({
        work_id: 'pg/int4@1',
        content_type: this.db.sql.public.Work.columns.content_type,
        score: 'pg/float8@1',
      })
      .build();

    const rows = await this.db.query(plan);

    return rows.map((row) => ({
      workId: row.work_id,
      contentType: row.content_type,
      score: row.score,
    }));
  }

  /** 查询 RecommendationHourlyMetric 最新已物化小时水位（空库返回 null）。 */
  async findLatestMetricsBucketHour(): Promise<Date | null> {
    const { maxHour } = await this.db.orm.public.RecommendationHourlyMetric.aggregate((a) => ({
      maxHour: a.max('bucket_hour'),
    }));
    return maxHour;
  }

  /** 冷启动时查询最早一条推荐相关埋点时间，确定历史追平起点。 */
  async findEarliestRecommendationEventTime(before: Date): Promise<Date | null> {
    const { minAt } = await this.db.orm.public.AnalyticsEvent.where((e) =>
      and(e.received_at.lt(before), e.event_type.in([...RECOMMENDATION_METRIC_EVENT_TYPES])),
    ).aggregate((a) => ({ minAt: a.min('received_at') }));
    return minAt;
  }

  /** 将 [start, end) 区间内的推荐埋点原子物化至 RecommendationHourlyMetric（幂等覆盖，单事务执行）。 */
  async materializeHourlyMetricsRange(
    start: Date,
    end: Date,
    updatedAt: Date,
  ): Promise<{ rowsWritten: number }> {
    const startParam = pgDateParam(start);
    const endParam = pgDateParam(end);
    const updatedAtParam = pgDateParam(updatedAt);

    return this.db.transaction(async (tx) => {
      await tx.orm.public.RecommendationHourlyMetric.where((m) =>
        and(m.bucket_hour.gte(start), m.bucket_hour.lt(end)),
      ).deleteAndCount();

      const inserted = await tx.execute(
        tx.raw.sql`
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
            WHERE e.received_at >= ${startParam}
              AND e.received_at < ${endParam}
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
            ${updatedAtParam} AS updated_at
          FROM attributed
          WHERE recall_source IN ('hot', 'latest', 'interest')
          GROUP BY bucket_hour, content_type, recall_source, position_bucket
        `
          .affectedCount()
          .build(),
      );

      return { rowsWritten: inserted.affectedRows };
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
    const bucketFormat = options.granularity === 'hour' ? 'YYYY-MM-DD HH24:00' : 'YYYY-MM-DD';

    const plan = this.db.sql.public.RecommendationHourlyMetric.as('m')
      .select((f, fns) => ({
        bucket:
          fns.raw`TO_CHAR(${f.bucket_hour} AT TIME ZONE ${SITE_TIME_ZONE}, ${bucketFormat})`.returns(
            'pg/text@1',
          ),
        recall_source: f.recall_source,
        impressions: fns.sum(f.impressions),
        clicks: fns.sum(f.clicks),
        chapter_views: fns.sum(f.chapter_views),
        chapter_completions: fns.sum(f.chapter_completions),
      }))
      .where((f, fns) => {
        const base = fns.and(
          fns.gte(f.bucket_hour, options.start),
          fns.lt(f.bucket_hour, options.end),
          fns.in(f.recall_source, ACTIVE_RECALL_SOURCE_LIST),
        );
        return contentType ? fns.and(base, fns.eq(f.content_type, contentType)) : base;
      })
      .groupBy((_f, fns) => fns.raw`"bucket"`.returns('pg/text@1'))
      .groupBy((f) => f.recall_source)
      .orderBy((_f, fns) => fns.raw`"bucket"`.returns('pg/text@1'), { direction: 'asc' })
      .orderBy((f) => f.recall_source, { direction: 'asc' })
      .build();

    const rows = await this.db.query(plan);

    return rows.map((row) => ({
      bucket: row.bucket,
      recallSource: toRecallSource(row.recall_source),
      impressions: Number(row.impressions ?? 0),
      clicks: Number(row.clicks ?? 0),
      chapterViews: Number(row.chapter_views ?? 0),
      chapterCompletions: Number(row.chapter_completions ?? 0),
    }));
  }

  /** 从 RecommendationHourlyMetric 预聚合表按推荐顺位区间（1–6 / 7–12 / 13–24 / 25+）汇总各通道曝光与点击。 */
  async queryRecommendationPositionBuckets(options: {
    start: Date;
    end: Date;
    scope: RecommendationScope;
  }): Promise<Array<RecommendationPositionRawRow>> {
    const contentType = scopeToContentType(options.scope);

    const rows = await this.db.orm.public.RecommendationHourlyMetric.where((m) =>
      and(
        m.bucket_hour.gte(options.start),
        m.bucket_hour.lt(options.end),
        m.recall_source.in(ACTIVE_RECALL_SOURCE_LIST),
        m.position_bucket.in(POSITION_BUCKET_LIST),
      ),
    )
      .with((q) => (contentType ? q.where({ content_type: contentType }) : undefined))
      .groupBy('position_bucket', 'recall_source')
      .aggregate((a) => ({
        impressions: a.sum('impressions'),
        clicks: a.sum('clicks'),
      }));

    return rows.map((row) => ({
      bucketKey: toPositionBucketKey(row.position_bucket),
      recallSource: toRecallSource(row.recall_source),
      impressions: row.impressions ?? 0,
      clicks: row.clicks ?? 0,
    }));
  }

  /** 从 RecommendationHourlyMetric 预聚合表汇总对比周期内的推荐总指标，用于计算 KPI 环比变化。 */
  async queryRecommendationTotals(options: {
    start: Date;
    end: Date;
    scope: RecommendationScope;
  }): Promise<RecommendationTotalsRawRow> {
    const contentType = scopeToContentType(options.scope);

    const totals = await this.db.orm.public.RecommendationHourlyMetric.where((m) =>
      and(
        m.bucket_hour.gte(options.start),
        m.bucket_hour.lt(options.end),
        m.recall_source.in(ACTIVE_RECALL_SOURCE_LIST),
      ),
    )
      .with((q) => (contentType ? q.where({ content_type: contentType }) : undefined))
      .aggregate((a) => ({
        impressions: a.sum('impressions'),
        clicks: a.sum('clicks'),
        chapterViews: a.sum('chapter_views'),
        chapterCompletions: a.sum('chapter_completions'),
      }));

    return {
      impressions: totals.impressions ?? 0,
      clicks: totals.clicks ?? 0,
      chapterViews: totals.chapterViews ?? 0,
      chapterCompletions: totals.chapterCompletions ?? 0,
    };
  }

  /** 统计指定区间内读者主动标记「不感兴趣」的次数。 */
  async countRecommendationDismissals(options: {
    start: Date;
    end: Date;
    scope: RecommendationScope;
  }): Promise<number> {
    const contentType = scopeToContentType(options.scope);

    const { count } = await this.db.orm.public.RecommendationExclusion.where((re) =>
      and(
        re.reason.eq(this.db.nativeEnums.public.RecommendationExclusionReason.members.Dismissed),
        re.created_at.gte(options.start),
        re.created_at.lt(options.end),
      ),
    )
      .with((q) =>
        contentType ? q.where((re) => re.work.some({ content_type: contentType })) : undefined,
      )
      .aggregate((a) => ({ count: a.count() }));

    return count;
  }
}
