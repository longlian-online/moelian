import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type {
  AdminAnalyticsChaptersQuery,
  AdminAnalyticsDateRangeQuery,
  AdminAnalyticsOverviewQuery,
  AdminAnalyticsWorksQuery,
  AdminWorkListItem,
  AnalyticsChapterRankItem,
  AnalyticsChapterSortKey,
  AnalyticsHotKeyword,
  AnalyticsMetrics,
  AnalyticsWorkRankItem,
  AnalyticsWorkSortKey,
} from '@moelian/contracts/admin';
import type { ContentType, SortOrder } from '@moelian/contracts/common';
import { DAY_MS, MAX_INT32, SITE_TIME_ZONE, siteDayRange } from '@moelian/contracts/common';
import type { PublicWorkRankingPeriod } from '@moelian/contracts/public';
import {
  CUSTOM_ANALYTICS_EVENT_CODES,
  SHARE_ANALYTICS_EVENT_CODES,
  WORK_ANALYTICS_EVENT_TYPE_LIST,
  WORK_ANALYTICS_EVENT_TYPES,
} from '@moelian/contracts/public';
import type { DbClient, DbTransactionClient, Models, Shape, SqlFragment } from '@moelian/db';
import {
  and,
  EMPTY_SQL,
  pgDateParam,
  pgIntArrayParam,
  pgTextArrayParam,
  sqlFragment,
} from '@moelian/db';

import { HOUR_MS, WEEK_MS } from './analytics-rollup.helper.ts';

export const ANALYTICS_WORK_FIELDS = ['id', 'title', 'content_type', 'length_type'] as const;

export type AnalyticsWorkHeader = Shape<
  Models.public_Work,
  { '+': (typeof ANALYTICS_WORK_FIELDS)[number] }
>;

export type AnalyticsWorkWithCover = Shape<
  Models.public_Work,
  {
    '+': (typeof ANALYTICS_WORK_FIELDS)[number];
    cover: { '+': 'key' };
  }
>;

export type MetricRow = Omit<AnalyticsMetrics, 'completionRate'>;

export type DailyMetricRow = MetricRow & {
  date: string;
};

export type WorkRankRow = Omit<AnalyticsWorkRankItem, 'coverUrl'> & {
  coverKey: string | null;
};

export type WorkVisitCount = Pick<AdminWorkListItem, 'viewCount' | 'chapterViewCount'>;

export type RankedWorkMetricRow = Pick<AdminWorkListItem, 'id' | 'viewCount' | 'chapterViewCount'>;

export interface ChapterVisitCountRow {
  chapterId: number;
  chapterViewCount: number;
}

export interface PublicHotRankingRow {
  workId: number;
  heatScore: number;
}

const PUBLIC_RANKING_HEAT_WEIGHTS = {
  detailView: 1,
  chapterView: 3,
  chapterCompletion: 6,
  shelfSave: 15,
  shareClick: 25,
} as const;

const PUBLIC_RANKING_PERIOD_SPECS: Readonly<
  Record<PublicWorkRankingPeriod, { days: number; halfLifeDays: number | null }>
> = {
  day: { days: 1, halfLifeDays: null },
  week: { days: 7, halfLifeDays: 4 },
  month: { days: 30, halfLifeDays: 14 },
};

// 各粒度已物化区间的右开边界（MAX(bucket_start) + 单位时长），由指标表主键索引实时探得。
export interface RollupWatermarks {
  lastHourEnd: Date | null;
  compactedDayEnd: Date | null;
  compactedWeekEnd: Date | null;
}

const WORK_METRIC_EVENT_TYPES: ReadonlyArray<string> = [
  ...WORK_ANALYTICS_EVENT_TYPE_LIST,
  ...SHARE_ANALYTICS_EVENT_CODES,
];

const maxDate = (a: Date | null, b: Date | null): Date | null => {
  if (!a) return b;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
};

// 分享事件兼容 properties 历史 ID；完读判定经 reading_attempt_id 索引点查以避免全表扫描 completions。
const buildRawWorkMetricRowsSql = (start: Date, end: Date): SqlFragment => {
  const startParam = pgDateParam(start);
  const endParam = pgDateParam(end);
  const allMetricEvents = pgTextArrayParam(WORK_METRIC_EVENT_TYPES);
  const widExpr = sqlFragment`COALESCE(e.work_id, CASE WHEN e.properties->>'workId' ~ '^[1-9][0-9]{0,9}$' THEN CASE WHEN (e.properties->>'workId')::bigint <= ${MAX_INT32} THEN (e.properties->>'workId')::integer END END)`;
  const cidExpr = sqlFragment`COALESCE(e.chapter_id, CASE WHEN e.properties->>'chapterId' ~ '^[1-9][0-9]{0,9}$' THEN CASE WHEN (e.properties->>'chapterId')::bigint <= ${MAX_INT32} THEN (e.properties->>'chapterId')::integer END END, 0)`;

  return sqlFragment`
    SELECT
      u.bucket_time,
      u.wid::integer AS wid,
      u.cid::integer AS cid,
      SUM(u.detail_views)::bigint AS detail_views,
      SUM(u.chapter_views)::bigint AS chapter_views,
      SUM(u.chapter_completions)::bigint AS chapter_completions,
      SUM(u.reading_attempts)::bigint AS reading_attempts,
      SUM(u.completed_attempts)::bigint AS completed_attempts,
      SUM(u.share_clicks)::bigint AS share_clicks,
      SUM(u.quote_clicks)::bigint AS quote_clicks
    FROM (
      WITH raw_events AS (
        SELECT
          e.id,
          e.event_type,
          e.reading_attempt_id,
          e.reading_session_id,
          e.received_at,
          ${widExpr} AS wid,
          ${cidExpr} AS cid
        FROM "AnalyticsEvent" e
        WHERE e.received_at >= ${startParam}
          AND e.received_at < ${endParam}
          AND e.event_type = ANY(${allMetricEvents})
      ),
      valid_events AS (
        SELECT * FROM raw_events WHERE wid IS NOT NULL
      ),
      starts AS (
        SELECT DISTINCT ON (ve.reading_attempt_id, ve.reading_session_id, ve.wid, ve.cid)
          ve.reading_attempt_id,
          ve.reading_session_id,
          ve.wid,
          ve.cid,
          ve.received_at
        FROM valid_events ve
        WHERE ve.event_type = ${WORK_ANALYTICS_EVENT_TYPES.chapter}
          AND ve.reading_attempt_id IS NOT NULL
          AND ve.reading_session_id IS NOT NULL
          AND ve.cid > 0
          AND NOT EXISTS (
            SELECT 1 FROM "AnalyticsEvent" prev
            WHERE prev.reading_attempt_id = ve.reading_attempt_id
              AND prev.reading_session_id = ve.reading_session_id
              AND prev.work_id = ve.wid
              AND prev.chapter_id = ve.cid
              AND prev.event_type = ${WORK_ANALYTICS_EVENT_TYPES.chapter}
              AND prev.received_at < ${startParam}
          )
        ORDER BY ve.reading_attempt_id, ve.reading_session_id, ve.wid, ve.cid, ve.received_at, ve.id
      )
      SELECT
        date_trunc('hour', ve.received_at) AS bucket_time,
        ve.wid,
        ve.cid,
        COUNT(*) FILTER (WHERE ve.event_type = ${WORK_ANALYTICS_EVENT_TYPES.detail})::bigint AS detail_views,
        COUNT(*) FILTER (WHERE ve.event_type = ${WORK_ANALYTICS_EVENT_TYPES.chapter})::bigint AS chapter_views,
        COUNT(*) FILTER (WHERE ve.event_type = ${WORK_ANALYTICS_EVENT_TYPES.chapter_complete})::bigint AS chapter_completions,
        0::bigint AS reading_attempts,
        0::bigint AS completed_attempts,
        COUNT(*) FILTER (WHERE ve.event_type = ${CUSTOM_ANALYTICS_EVENT_CODES.workShareClick})::bigint AS share_clicks,
        COUNT(*) FILTER (WHERE ve.event_type = ${CUSTOM_ANALYTICS_EVENT_CODES.novelQuoteShareClick})::bigint AS quote_clicks
      FROM valid_events ve
      GROUP BY 1, 2, 3
      UNION ALL
      SELECT
        date_trunc('hour', s.received_at) AS bucket_time,
        s.wid,
        s.cid,
        0::bigint,
        0::bigint,
        0::bigint,
        COUNT(*)::bigint AS reading_attempts,
        COUNT(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM "AnalyticsEvent" c
          WHERE c.reading_attempt_id = s.reading_attempt_id
            AND c.reading_session_id = s.reading_session_id
            AND c.work_id = s.wid
            AND c.chapter_id = s.cid
            AND c.event_type = ${WORK_ANALYTICS_EVENT_TYPES.chapter_complete}
            AND c.received_at >= s.received_at
            AND c.received_at >= ${startParam}
        ))::bigint AS completed_attempts,
        0::bigint,
        0::bigint
      FROM starts s
      GROUP BY 1, 2, 3
    ) u
    GROUP BY u.bucket_time, u.wid, u.cid
  `;
};

const buildRawKeywordRowsSql = (start: Date, end: Date): SqlFragment => sqlFragment`
  SELECT
    raw_kw.bucket_time,
    LOWER(raw_kw.kw) AS norm_keyword,
    MIN(raw_kw.kw) AS display_keyword,
    COUNT(*)::bigint AS search_count
  FROM (
    SELECT
      date_trunc('hour', e.received_at) AS bucket_time,
      TRIM(e.properties->>'keyword') AS kw
    FROM "AnalyticsEvent" e
    WHERE e.event_type = ${CUSTOM_ANALYTICS_EVENT_CODES.searchSubmit}
      AND e.received_at >= ${pgDateParam(start)}
      AND e.received_at < ${pgDateParam(end)}
      AND NULLIF(TRIM(e.properties->>'keyword'), '') IS NOT NULL
  ) raw_kw
  GROUP BY raw_kw.bucket_time, LOWER(raw_kw.kw)
`;

const WORK_SORT_COLUMNS: Record<AnalyticsWorkSortKey, SqlFragment> = {
  title: sqlFragment`title`,
  contentType: sqlFragment`"contentType"`,
  detailViews: sqlFragment`"detailViews"`,
  chapterViews: sqlFragment`"chapterViews"`,
  completionRate: sqlFragment`"completionRate"`,
  shareClicks: sqlFragment`"shareClicks"`,
  quoteClicks: sqlFragment`"quoteClicks"`,
};

const CHAPTER_SORT_COLUMNS: Record<AnalyticsChapterSortKey, SqlFragment> = {
  sortOrder: sqlFragment`"sortOrder"`,
  title: sqlFragment`title`,
  chapterViews: sqlFragment`"chapterViews"`,
  completions: sqlFragment`completions`,
  completionRate: sqlFragment`"completionRate"`,
  quoteClicks: sqlFragment`"quoteClicks"`,
};

const buildChapterOrderSql = (
  sort?: AnalyticsChapterSortKey,
  order?: 'asc' | 'desc',
): SqlFragment => {
  if (!sort) return sqlFragment`"sortOrder" ASC, id ASC`;
  const dirSql = order === 'asc' ? sqlFragment`ASC` : sqlFragment`DESC`;
  if (sort === 'sortOrder') return sqlFragment`"sortOrder" ${dirSql}, id ASC`;
  return sqlFragment`${CHAPTER_SORT_COLUMNS[sort]} ${dirSql} NULLS LAST, "sortOrder" ASC, id ASC`;
};

const buildRangeWeekSpanSql = (table: SqlFragment, start: Date, end: Date): SqlFragment => {
  const maxWeekStart = new Date(end.getTime() - 7 * DAY_MS);
  return sqlFragment`
    SELECT
      MIN("bucket_start") AS w_start,
      MAX("bucket_start") + INTERVAL '7 days' AS w_end
    FROM ${table}
    WHERE "granularity" = 'Week'::"AnalyticsGranularity"
      AND "bucket_start" >= ${pgDateParam(start)}
      AND "bucket_start" <= ${pgDateParam(maxWeekStart)}
  `;
};

const buildDayCutoffSql = (table: SqlFragment): SqlFragment => sqlFragment`
  SELECT GREATEST(
    (SELECT MAX("bucket_start") + INTERVAL '7 days'
     FROM ${table}
     WHERE "granularity" = 'Week'::"AnalyticsGranularity"),
    (SELECT MAX("bucket_start") + INTERVAL '1 day'
     FROM ${table}
     WHERE "granularity" = 'Day'::"AnalyticsGranularity")
  ) AS d_end
`;

const buildAllTimeRollBoundsSql = (table: SqlFragment): SqlFragment => sqlFragment`
  SELECT
    w.w_end,
    GREATEST(w.w_end, d.raw_d_end) AS d_end
  FROM (
    SELECT MAX("bucket_start") + INTERVAL '7 days' AS w_end
    FROM ${table}
    WHERE "granularity" = 'Week'::"AnalyticsGranularity"
  ) w
  CROSS JOIN (
    SELECT MAX("bucket_start") + INTERVAL '1 day' AS raw_d_end
    FROM ${table}
    WHERE "granularity" = 'Day'::"AnalyticsGranularity"
  ) d
`;

const buildRangeWorkMetricSlicesSql = (start: Date, end: Date, workId?: number): SqlFragment => {
  const startParam = pgDateParam(start);
  const endParam = pgDateParam(end);
  const workFilter = workId ? sqlFragment`AND m."work_id" = ${workId}` : EMPTY_SQL;
  return sqlFragment`
    SELECT
      m."work_id" AS wid,
      m."chapter_id" AS cid,
      m."detail_views",
      m."chapter_views",
      m."chapter_completions",
      m."reading_attempts",
      m."completed_attempts",
      m."share_clicks",
      m."quote_clicks"
    FROM "AnalyticsWorkMetric" m
    CROSS JOIN week_span ws
    WHERE m."granularity" = 'Week'::"AnalyticsGranularity"
      AND ws.w_start IS NOT NULL
      AND m."bucket_start" >= ws.w_start
      AND m."bucket_start" < ws.w_end
      ${workFilter}
    UNION ALL
    SELECT
      m."work_id" AS wid,
      m."chapter_id" AS cid,
      m."detail_views",
      m."chapter_views",
      m."chapter_completions",
      m."reading_attempts",
      m."completed_attempts",
      m."share_clicks",
      m."quote_clicks"
    FROM "AnalyticsWorkMetric" m
    CROSS JOIN week_span ws
    WHERE m."granularity" = 'Day'::"AnalyticsGranularity"
      AND m."bucket_start" >= ${startParam}
      AND m."bucket_start" < COALESCE(ws.w_start, ${endParam})
      ${workFilter}
    UNION ALL
    SELECT
      m."work_id" AS wid,
      m."chapter_id" AS cid,
      m."detail_views",
      m."chapter_views",
      m."chapter_completions",
      m."reading_attempts",
      m."completed_attempts",
      m."share_clicks",
      m."quote_clicks"
    FROM "AnalyticsWorkMetric" m
    CROSS JOIN week_span ws
    WHERE m."granularity" = 'Day'::"AnalyticsGranularity"
      AND ws.w_start IS NOT NULL
      AND m."bucket_start" >= ws.w_end
      AND m."bucket_start" < ${endParam}
      ${workFilter}
    UNION ALL
    SELECT
      m."work_id" AS wid,
      m."chapter_id" AS cid,
      m."detail_views",
      m."chapter_views",
      m."chapter_completions",
      m."reading_attempts",
      m."completed_attempts",
      m."share_clicks",
      m."quote_clicks"
    FROM "AnalyticsWorkMetric" m
    CROSS JOIN day_cutoff dc
    WHERE m."granularity" = 'Hour'::"AnalyticsGranularity"
      AND m."bucket_start" >= GREATEST(${startParam}, COALESCE(dc.d_end, ${startParam}))
      AND m."bucket_start" < ${endParam}
      ${workFilter}
  `;
};

const buildAllTimeWorkVisitSlicesSql = (workIds: Array<number>): SqlFragment => {
  const idsParam = pgIntArrayParam(workIds);
  return sqlFragment`
    SELECT
      m."work_id",
      SUM(m."detail_views")::bigint AS detail_views,
      SUM(m."chapter_views")::bigint AS chapter_views
    FROM "AnalyticsWorkMetric" m
    WHERE m."granularity" = 'Week'::"AnalyticsGranularity"
      AND m."work_id" = ANY(${idsParam})
    GROUP BY m."work_id"
    UNION ALL
    SELECT
      m."work_id",
      SUM(m."detail_views")::bigint AS detail_views,
      SUM(m."chapter_views")::bigint AS chapter_views
    FROM "AnalyticsWorkMetric" m
    CROSS JOIN roll_bounds rb
    WHERE m."granularity" = 'Day'::"AnalyticsGranularity"
      AND m."work_id" = ANY(${idsParam})
      AND (rb.w_end IS NULL OR m."bucket_start" >= rb.w_end)
    GROUP BY m."work_id"
    UNION ALL
    SELECT
      m."work_id",
      SUM(m."detail_views")::bigint AS detail_views,
      SUM(m."chapter_views")::bigint AS chapter_views
    FROM "AnalyticsWorkMetric" m
    CROSS JOIN roll_bounds rb
    WHERE m."granularity" = 'Hour'::"AnalyticsGranularity"
      AND m."work_id" = ANY(${idsParam})
      AND (rb.d_end IS NULL OR m."bucket_start" >= rb.d_end)
    GROUP BY m."work_id"
  `;
};

@Injectable()
export class AnalyticsRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  /** 已归档自然日直接读 Day，尚未归档至 Day 的近期整点读 >= d_end 的 Hour，零重叠输出按日趋势。 */
  async queryDailyMetricRows(
    query: AdminAnalyticsOverviewQuery,
    workId?: number,
  ): Promise<Array<DailyMetricRow>> {
    const { start, end } = siteDayRange(query.start, query.end);
    const startParam = pgDateParam(start);
    const endParam = pgDateParam(end);
    const workFilter = workId ? sqlFragment`AND m."work_id" = ${workId}` : EMPTY_SQL;

    const plan = this.db.raw.sql`
      WITH day_cutoff AS (
        ${buildDayCutoffSql(sqlFragment`"AnalyticsWorkMetric"`)}
      ),
      daily_slices AS (
        SELECT
          m."bucket_start",
          m."work_id",
          m."detail_views",
          m."chapter_views",
          m."chapter_completions",
          m."share_clicks",
          m."quote_clicks",
          m."reading_attempts",
          m."completed_attempts"
        FROM "AnalyticsWorkMetric" m
        WHERE m."granularity" = 'Day'::"AnalyticsGranularity"
          AND m."bucket_start" >= ${startParam}
          AND m."bucket_start" < ${endParam}
          ${workFilter}
        UNION ALL
        SELECT
          m."bucket_start",
          m."work_id",
          m."detail_views",
          m."chapter_views",
          m."chapter_completions",
          m."share_clicks",
          m."quote_clicks",
          m."reading_attempts",
          m."completed_attempts"
        FROM "AnalyticsWorkMetric" m
        CROSS JOIN day_cutoff dc
        WHERE m."granularity" = 'Hour'::"AnalyticsGranularity"
          AND m."bucket_start" >= GREATEST(${startParam}, COALESCE(dc.d_end, ${startParam}))
          AND m."bucket_start" < ${endParam}
          ${workFilter}
      )
      SELECT
        to_char(s."bucket_start" AT TIME ZONE ${SITE_TIME_ZONE}, 'YYYY-MM-DD') AS date,
        SUM(s."detail_views")::float8 AS "detailViews",
        SUM(s."chapter_views")::float8 AS "chapterViews",
        SUM(s."chapter_completions")::float8 AS completions,
        SUM(s."share_clicks")::float8 AS "shareClicks",
        SUM(s."quote_clicks")::float8 AS "quoteClicks",
        SUM(s."reading_attempts")::float8 AS attempts,
        SUM(s."completed_attempts")::float8 AS "completedAttempts"
      FROM daily_slices s
      JOIN "Work" w ON w.id = s."work_id"
      WHERE w.deleted_at IS NULL
        ${query.contentType ? sqlFragment`AND w.content_type = ${query.contentType}::"ContentType"` : EMPTY_SQL}
        ${query.lengthType ? sqlFragment`AND w.length_type = ${query.lengthType}::"LengthType"` : EMPTY_SQL}
      GROUP BY 1
    `
      .returnsRow({
        date: 'pg/text@1',
        detailViews: 'pg/float8@1',
        chapterViews: 'pg/float8@1',
        completions: 'pg/float8@1',
        shareClicks: 'pg/float8@1',
        quoteClicks: 'pg/float8@1',
        attempts: 'pg/float8@1',
        completedAttempts: 'pg/float8@1',
      })
      .build();

    return this.db.query(plan);
  }

  async queryHotKeywords(query: AdminAnalyticsDateRangeQuery): Promise<Array<AnalyticsHotKeyword>> {
    const { start, end } = siteDayRange(query.start, query.end);
    const startParam = pgDateParam(start);
    const endParam = pgDateParam(end);

    const plan = this.db.raw.sql`
      WITH week_span AS (
        ${buildRangeWeekSpanSql(sqlFragment`"AnalyticsKeywordMetric"`, start, end)}
      ),
      day_cutoff AS (
        ${buildDayCutoffSql(sqlFragment`"AnalyticsKeywordMetric"`)}
      ),
      keyword_slices AS (
        SELECT m."norm_keyword", m."display_keyword", m."search_count"
        FROM "AnalyticsKeywordMetric" m
        CROSS JOIN week_span ws
        WHERE m."granularity" = 'Week'::"AnalyticsGranularity"
          AND ws.w_start IS NOT NULL
          AND m."bucket_start" >= ws.w_start
          AND m."bucket_start" < ws.w_end
        UNION ALL
        SELECT m."norm_keyword", m."display_keyword", m."search_count"
        FROM "AnalyticsKeywordMetric" m
        CROSS JOIN week_span ws
        WHERE m."granularity" = 'Day'::"AnalyticsGranularity"
          AND m."bucket_start" >= ${startParam}
          AND m."bucket_start" < COALESCE(ws.w_start, ${endParam})
        UNION ALL
        SELECT m."norm_keyword", m."display_keyword", m."search_count"
        FROM "AnalyticsKeywordMetric" m
        CROSS JOIN week_span ws
        WHERE m."granularity" = 'Day'::"AnalyticsGranularity"
          AND ws.w_start IS NOT NULL
          AND m."bucket_start" >= ws.w_end
          AND m."bucket_start" < ${endParam}
        UNION ALL
        SELECT m."norm_keyword", m."display_keyword", m."search_count"
        FROM "AnalyticsKeywordMetric" m
        CROSS JOIN day_cutoff dc
        WHERE m."granularity" = 'Hour'::"AnalyticsGranularity"
          AND m."bucket_start" >= GREATEST(${startParam}, COALESCE(dc.d_end, ${startParam}))
          AND m."bucket_start" < ${endParam}
      )
      SELECT
        MIN("display_keyword") AS keyword,
        SUM("search_count")::integer AS count
      FROM keyword_slices
      GROUP BY "norm_keyword"
      ORDER BY count DESC, "norm_keyword" ASC
      LIMIT 10
    `
      .returnsRow({
        keyword: 'pg/text@1',
        count: 'pg/int4@1',
      })
      .build();

    return this.db.query(plan);
  }

  async queryWorkRankPage(query: AdminAnalyticsWorksQuery): Promise<Array<WorkRankRow>> {
    const { start, end } = siteDayRange(query.start, query.end);
    const limit = query.limit ?? 10;
    const offset = ((query.page ?? 1) - 1) * limit;
    const colSql = WORK_SORT_COLUMNS[query.sort ?? 'chapterViews'];
    const dirSql = query.order === 'asc' ? sqlFragment`ASC` : sqlFragment`DESC`;
    const workCols = this.db.sql.public.Work.columns;

    const plan = this.db.raw.sql`
      WITH week_span AS (
        ${buildRangeWeekSpanSql(sqlFragment`"AnalyticsWorkMetric"`, start, end)}
      ),
      day_cutoff AS (
        ${buildDayCutoffSql(sqlFragment`"AnalyticsWorkMetric"`)}
      ),
      metric_slices AS (
        ${buildRangeWorkMetricSlicesSql(start, end)}
      ),
      work_metrics AS (
        SELECT
          wid,
          SUM(detail_views)::float8 AS "detailViews",
          SUM(chapter_views)::float8 AS "chapterViews",
          SUM(chapter_completions)::float8 AS completions,
          SUM(share_clicks)::float8 AS "shareClicks",
          SUM(quote_clicks)::float8 AS "quoteClicks",
          SUM(reading_attempts)::float8 AS attempts,
          SUM(completed_attempts)::float8 AS "completedAttempts"
        FROM metric_slices
        GROUP BY wid
      ),
      ranked AS (
        SELECT
          w.id::integer AS id,
          w.title,
          w.content_type AS "contentType",
          w.length_type AS "lengthType",
          r.key AS "coverKey",
          COALESCE(m."detailViews", 0)::float8 AS "detailViews",
          COALESCE(m."chapterViews", 0)::float8 AS "chapterViews",
          COALESCE(m.completions, 0)::float8 AS completions,
          COALESCE(m.attempts, 0)::float8 AS attempts,
          COALESCE(m."completedAttempts", 0)::float8 AS "completedAttempts",
          CASE WHEN COALESCE(m.attempts, 0) > 0 THEN m."completedAttempts" / m.attempts ELSE NULL END::float8 AS "completionRate",
          COALESCE(m."shareClicks", 0)::float8 AS "shareClicks",
          COALESCE(m."quoteClicks", 0)::float8 AS "quoteClicks"
        FROM "Work" w
        LEFT JOIN "Resource" r ON r.id = w.cover_id
        LEFT JOIN work_metrics m ON m.wid = w.id
        WHERE w.deleted_at IS NULL
          ${query.contentType ? sqlFragment`AND w.content_type = ${query.contentType}::"ContentType"` : EMPTY_SQL}
          ${query.lengthType ? sqlFragment`AND w.length_type = ${query.lengthType}::"LengthType"` : EMPTY_SQL}
      )
      SELECT * FROM ranked
      ORDER BY ${colSql} ${dirSql} NULLS LAST, id ASC
      LIMIT ${limit} OFFSET ${offset}
    `
      .returnsRow({
        id: 'pg/int4@1',
        title: workCols.title,
        contentType: workCols.content_type,
        lengthType: workCols.length_type,
        coverKey: { codecId: 'pg/text@1', nullable: true },
        detailViews: 'pg/float8@1',
        chapterViews: 'pg/float8@1',
        completions: 'pg/float8@1',
        attempts: 'pg/float8@1',
        completedAttempts: 'pg/float8@1',
        completionRate: { codecId: 'pg/float8@1', nullable: true },
        shareClicks: 'pg/float8@1',
        quoteClicks: 'pg/float8@1',
      })
      .build();

    return this.db.query(plan);
  }

  async queryChapterRankPage(
    query: AdminAnalyticsChaptersQuery,
    workId: number,
  ): Promise<Array<AnalyticsChapterRankItem>> {
    const { start, end } = siteDayRange(query.start, query.end);
    const limit = query.limit ?? 10;
    const offset = ((query.page ?? 1) - 1) * limit;
    const orderSql = buildChapterOrderSql(query.sort, query.order);
    const chapterCols = this.db.sql.public.Chapter.columns;

    const plan = this.db.raw.sql`
      WITH week_span AS (
        ${buildRangeWeekSpanSql(sqlFragment`"AnalyticsWorkMetric"`, start, end)}
      ),
      day_cutoff AS (
        ${buildDayCutoffSql(sqlFragment`"AnalyticsWorkMetric"`)}
      ),
      metric_slices AS (
        ${buildRangeWorkMetricSlicesSql(start, end, workId)}
      ),
      chapter_metrics AS (
        SELECT
          cid,
          SUM(detail_views)::float8 AS "detailViews",
          SUM(chapter_views)::float8 AS "chapterViews",
          SUM(chapter_completions)::float8 AS completions,
          SUM(share_clicks)::float8 AS "shareClicks",
          SUM(quote_clicks)::float8 AS "quoteClicks",
          SUM(reading_attempts)::float8 AS attempts,
          SUM(completed_attempts)::float8 AS "completedAttempts"
        FROM metric_slices
        WHERE cid > 0
        GROUP BY cid
      ),
      ranked AS (
        SELECT
          ch.id::integer AS id,
          ch.title,
          ch.sort_order::integer AS "sortOrder",
          COALESCE(m."detailViews", 0)::float8 AS "detailViews",
          COALESCE(m."chapterViews", 0)::float8 AS "chapterViews",
          COALESCE(m.completions, 0)::float8 AS completions,
          COALESCE(m.attempts, 0)::float8 AS attempts,
          COALESCE(m."completedAttempts", 0)::float8 AS "completedAttempts",
          CASE WHEN COALESCE(m.attempts, 0) > 0 THEN m."completedAttempts" / m.attempts ELSE NULL END::float8 AS "completionRate",
          COALESCE(m."shareClicks", 0)::float8 AS "shareClicks",
          COALESCE(m."quoteClicks", 0)::float8 AS "quoteClicks"
        FROM "Chapter" ch
        LEFT JOIN chapter_metrics m ON m.cid = ch.id
        WHERE ch.work_id = ${workId} AND ch.deleted_at IS NULL
      )
      SELECT id, title, "sortOrder", "detailViews", "chapterViews", completions, attempts, "completedAttempts", "completionRate", "shareClicks", "quoteClicks"
      FROM ranked
      ORDER BY ${orderSql}
      LIMIT ${limit} OFFSET ${offset}
    `
      .returnsRow({
        id: 'pg/int4@1',
        title: chapterCols.title,
        sortOrder: 'pg/int4@1',
        detailViews: 'pg/float8@1',
        chapterViews: 'pg/float8@1',
        completions: 'pg/float8@1',
        attempts: 'pg/float8@1',
        completedAttempts: 'pg/float8@1',
        completionRate: { codecId: 'pg/float8@1', nullable: true },
        shareClicks: 'pg/float8@1',
        quoteClicks: 'pg/float8@1',
      })
      .build();

    return this.db.query(plan);
  }

  async queryWorkVisitCounts(workIds: Array<number>): Promise<Array<RankedWorkMetricRow>> {
    if (workIds.length === 0) return [];

    const plan = this.db.raw.sql`
      WITH roll_bounds AS (
        ${buildAllTimeRollBoundsSql(sqlFragment`"AnalyticsWorkMetric"`)}
      ),
      visit_slices AS (
        ${buildAllTimeWorkVisitSlicesSql(workIds)}
      )
      SELECT
        "work_id"::integer AS id,
        SUM(detail_views)::float8 AS "viewCount",
        SUM(chapter_views)::float8 AS "chapterViewCount"
      FROM visit_slices
      GROUP BY "work_id"
    `
      .returnsRow({
        id: 'pg/int4@1',
        viewCount: 'pg/float8@1',
        chapterViewCount: 'pg/float8@1',
      })
      .build();

    return this.db.query(plan);
  }

  async findLatestArchivedDay(): Promise<Date | null> {
    const plan = this.db.raw.sql`
      SELECT MAX("bucket_start") AS latest_day
      FROM "AnalyticsWorkMetric"
      WHERE "granularity" = 'Day'::"AnalyticsGranularity"
    `
      .returnsRow({ latest_day: { codecId: 'pg/timestamptz-date@1', nullable: true } })
      .build();
    const rows = await this.db.query(plan);
    return rows[0]?.latest_day ?? null;
  }

  /** 基于最新已归档 Day 锚点聚合近 1/7/30 日热度：单章降序衰减拉平长短篇，叠加收藏/分享与周月半衰期。 */
  async queryPublicHotRankings(params: {
    latestDay: Date;
    period: PublicWorkRankingPeriod;
    contentType?: ContentType;
    limit: number;
  }): Promise<Array<PublicHotRankingRow>> {
    if (params.limit <= 0) {
      return [];
    }

    const spec = PUBLIC_RANKING_PERIOD_SPECS[params.period];
    const windowStart = new Date(params.latestDay.getTime() - (spec.days - 1) * DAY_MS);
    const windowEnd = new Date(params.latestDay.getTime() + DAY_MS);
    const windowStartParam = pgDateParam(windowStart);
    const windowEndParam = pgDateParam(windowEnd);
    const contentTypeFilter = params.contentType
      ? sqlFragment`AND w."content_type" = ${params.contentType}::"ContentType"`
      : EMPTY_SQL;
    const decayExpr =
      spec.halfLifeDays === null
        ? sqlFragment`1.0::double precision`
        : sqlFragment`POWER(
            0.5::double precision,
            GREATEST(
              0.0::double precision,
              EXTRACT(EPOCH FROM (${pgDateParam(params.latestDay)} - ds."bucket_start"))::double precision / 86400.0
            ) / ${spec.halfLifeDays}::double precision
          )`;

    const plan = this.db.raw.sql`
      WITH eligible_works AS (
        SELECT
          w.id,
          w."last_chapter_published_at"
        FROM "Work" w
        WHERE w."status" = 'Published'::"PublishStatus"
          AND w."deleted_at" IS NULL
          ${contentTypeFilter}
      ),
      scoped_day_metrics AS (
        SELECT
          m."bucket_start",
          m."work_id" AS wid,
          m."chapter_id",
          m."detail_views"::double precision AS detail_views,
          m."chapter_views"::double precision AS chapter_views,
          m."chapter_completions"::double precision AS chapter_completions,
          (m."share_clicks" + m."quote_clicks")::double precision AS share_clicks
        FROM "AnalyticsWorkMetric" m
        INNER JOIN eligible_works ew ON ew.id = m."work_id"
        WHERE m."granularity" = 'Day'::"AnalyticsGranularity"
          AND m."bucket_start" >= ${windowStartParam}
          AND m."bucket_start" < ${windowEndParam}
      ),
      daily_base AS (
        SELECT
          "bucket_start",
          wid,
          (
            SUM(detail_views) * ${PUBLIC_RANKING_HEAT_WEIGHTS.detailView}
            + SUM(share_clicks) * ${PUBLIC_RANKING_HEAT_WEIGHTS.shareClick}
          ) AS score
        FROM scoped_day_metrics
        GROUP BY "bucket_start", wid
      ),
      chapter_ranked AS (
        SELECT
          "bucket_start",
          wid,
          chapter_views,
          chapter_completions,
          ROW_NUMBER() OVER (
            PARTITION BY "bucket_start", wid
            ORDER BY chapter_views DESC, "chapter_id" ASC
          ) AS view_rn,
          ROW_NUMBER() OVER (
            PARTITION BY "bucket_start", wid
            ORDER BY chapter_completions DESC, "chapter_id" ASC
          ) AS completion_rn
        FROM scoped_day_metrics
        WHERE chapter_views > 0 OR chapter_completions > 0
      ),
      daily_chapter AS (
        SELECT
          "bucket_start",
          wid,
          (
            SUM(chapter_views / view_rn::double precision)
              * ${PUBLIC_RANKING_HEAT_WEIGHTS.chapterView}
            + SUM(chapter_completions / completion_rn::double precision)
              * ${PUBLIC_RANKING_HEAT_WEIGHTS.chapterCompletion}
          ) AS score
        FROM chapter_ranked
        GROUP BY "bucket_start", wid
      ),
      daily_shelf AS (
        SELECT
          (date_trunc('day', s."saved_at" AT TIME ZONE ${SITE_TIME_ZONE}) AT TIME ZONE ${SITE_TIME_ZONE}) AS "bucket_start",
          s."work_id" AS wid,
          (COUNT(*)::double precision * ${PUBLIC_RANKING_HEAT_WEIGHTS.shelfSave}) AS score
        FROM "UserShelfItem" s
        INNER JOIN eligible_works ew ON ew.id = s."work_id"
        WHERE s."saved_at" >= ${windowStartParam}
          AND s."saved_at" < ${windowEndParam}
        GROUP BY 1, s."work_id"
      ),
      daily_scores AS (
        SELECT "bucket_start", wid, score FROM daily_base WHERE score > 0
        UNION ALL
        SELECT "bucket_start", wid, score FROM daily_chapter WHERE score > 0
        UNION ALL
        SELECT "bucket_start", wid, score FROM daily_shelf
      ),
      work_heat AS (
        SELECT
          ds.wid,
          SUM(ds.score * ${decayExpr})::double precision AS heat_score
        FROM daily_scores ds
        GROUP BY ds.wid
        HAVING ROUND(SUM(ds.score * ${decayExpr})) > 0
      )
      SELECT
        ew.id::integer AS "workId",
        ROUND(wh.heat_score)::double precision AS "heatScore"
      FROM work_heat wh
      INNER JOIN eligible_works ew ON ew.id = wh.wid
      ORDER BY wh.heat_score DESC, ew."last_chapter_published_at" DESC NULLS LAST, ew.id DESC
      LIMIT ${params.limit}
    `
      .returnsRow({
        workId: 'pg/int4@1',
        heatScore: 'pg/float8@1',
      })
      .build();

    const rows = await this.db.query(plan);

    return rows.map((row) => ({
      workId: row.workId,
      heatScore: Math.round(row.heatScore),
    }));
  }

  /** 目标周期无上榜作品时的全历史热度兜底，沿用 Week/Day/Hour 零重叠预聚合与书架收藏。 */
  async queryPublicAllTimeHotRankings(params: {
    contentType?: ContentType;
    limit: number;
  }): Promise<Array<PublicHotRankingRow>> {
    if (params.limit <= 0) {
      return [];
    }

    const contentTypeFilter = params.contentType
      ? sqlFragment`AND w."content_type" = ${params.contentType}::"ContentType"`
      : EMPTY_SQL;

    const plan = this.db.raw.sql`
      WITH eligible_works AS (
        SELECT
          w.id,
          w."last_chapter_published_at"
        FROM "Work" w
        WHERE w."status" = 'Published'::"PublishStatus"
          AND w."deleted_at" IS NULL
          ${contentTypeFilter}
      ),
      roll_bounds AS (
        ${buildAllTimeRollBoundsSql(sqlFragment`"AnalyticsWorkMetric"`)}
      ),
      metric_slices AS (
        SELECT
          m."work_id" AS wid,
          m."detail_views",
          m."chapter_views",
          m."chapter_completions",
          m."share_clicks",
          m."quote_clicks"
        FROM "AnalyticsWorkMetric" m
        INNER JOIN eligible_works ew ON ew.id = m."work_id"
        WHERE m."granularity" = 'Week'::"AnalyticsGranularity"
        UNION ALL
        SELECT
          m."work_id" AS wid,
          m."detail_views",
          m."chapter_views",
          m."chapter_completions",
          m."share_clicks",
          m."quote_clicks"
        FROM "AnalyticsWorkMetric" m
        INNER JOIN eligible_works ew ON ew.id = m."work_id"
        CROSS JOIN roll_bounds rb
        WHERE m."granularity" = 'Day'::"AnalyticsGranularity"
          AND (rb.w_end IS NULL OR m."bucket_start" >= rb.w_end)
        UNION ALL
        SELECT
          m."work_id" AS wid,
          m."detail_views",
          m."chapter_views",
          m."chapter_completions",
          m."share_clicks",
          m."quote_clicks"
        FROM "AnalyticsWorkMetric" m
        INNER JOIN eligible_works ew ON ew.id = m."work_id"
        CROSS JOIN roll_bounds rb
        WHERE m."granularity" = 'Hour'::"AnalyticsGranularity"
          AND (rb.d_end IS NULL OR m."bucket_start" >= rb.d_end)
      ),
      heat_parts AS (
        SELECT
          wid,
          (
            SUM(detail_views)::double precision * ${PUBLIC_RANKING_HEAT_WEIGHTS.detailView}
            + SUM(chapter_views)::double precision * ${PUBLIC_RANKING_HEAT_WEIGHTS.chapterView}
            + SUM(chapter_completions)::double precision * ${PUBLIC_RANKING_HEAT_WEIGHTS.chapterCompletion}
            + (SUM(share_clicks) + SUM(quote_clicks))::double precision * ${PUBLIC_RANKING_HEAT_WEIGHTS.shareClick}
          ) AS score
        FROM metric_slices
        GROUP BY wid
        UNION ALL
        SELECT
          s."work_id" AS wid,
          (COUNT(*)::double precision * ${PUBLIC_RANKING_HEAT_WEIGHTS.shelfSave}) AS score
        FROM "UserShelfItem" s
        INNER JOIN eligible_works ew ON ew.id = s."work_id"
        GROUP BY s."work_id"
      ),
      work_heat AS (
        SELECT
          wid,
          SUM(score)::double precision AS heat_score
        FROM heat_parts
        GROUP BY wid
        HAVING ROUND(SUM(score)) > 0
      )
      SELECT
        ew.id::integer AS "workId",
        ROUND(wh.heat_score)::double precision AS "heatScore"
      FROM work_heat wh
      INNER JOIN eligible_works ew ON ew.id = wh.wid
      ORDER BY wh.heat_score DESC, ew."last_chapter_published_at" DESC NULLS LAST, ew.id DESC
      LIMIT ${params.limit}
    `
      .returnsRow({
        workId: 'pg/int4@1',
        heatScore: 'pg/float8@1',
      })
      .build();

    const rows = await this.db.query(plan);

    return rows.map((row) => ({
      workId: row.workId,
      heatScore: Math.round(row.heatScore),
    }));
  }

  /** 基于 Week 主干、未成周 Day 与未成日 Hour 边缘对候选作品集单次排序分页，同时带回双计数。 */
  async rankWorkIdsByMetrics(params: {
    candidateIds: Array<number>;
    metric: 'viewCount' | 'chapterViewCount';
    order: SortOrder;
    skip: number;
    take: number;
  }): Promise<Array<RankedWorkMetricRow>> {
    if (params.candidateIds.length === 0) return [];
    const orderCol =
      params.metric === 'viewCount'
        ? sqlFragment`COALESCE(m.detail_views, 0)`
        : sqlFragment`COALESCE(m.chapter_views, 0)`;
    const dirSql = params.order === 'asc' ? sqlFragment`ASC` : sqlFragment`DESC`;

    const plan = this.db.raw.sql`
      WITH roll_bounds AS (
        ${buildAllTimeRollBoundsSql(sqlFragment`"AnalyticsWorkMetric"`)}
      ),
      visit_slices AS (
        ${buildAllTimeWorkVisitSlicesSql(params.candidateIds)}
      ),
      totals AS (
        SELECT
          "work_id",
          SUM(detail_views)::bigint AS detail_views,
          SUM(chapter_views)::bigint AS chapter_views
        FROM visit_slices
        GROUP BY "work_id"
      )
      SELECT
        c.id::integer AS id,
        COALESCE(m.detail_views, 0)::float8 AS "viewCount",
        COALESCE(m.chapter_views, 0)::float8 AS "chapterViewCount"
      FROM unnest(${pgIntArrayParam(params.candidateIds)}) AS c(id)
      LEFT JOIN totals m ON m."work_id" = c.id
      ORDER BY ${orderCol} ${dirSql}, c.id DESC
      LIMIT ${params.take} OFFSET ${params.skip}
    `
      .returnsRow({
        id: 'pg/int4@1',
        viewCount: 'pg/float8@1',
        chapterViewCount: 'pg/float8@1',
      })
      .build();

    return this.db.query(plan);
  }

  async queryChapterVisitCounts(chapterIds: Array<number>): Promise<Array<ChapterVisitCountRow>> {
    if (chapterIds.length === 0) return [];
    const idsParam = pgIntArrayParam(chapterIds);

    const plan = this.db.raw.sql`
      WITH roll_bounds AS (
        ${buildAllTimeRollBoundsSql(sqlFragment`"AnalyticsWorkMetric"`)}
      ),
      chapter_slices AS (
        SELECT
          m."chapter_id",
          SUM(m."chapter_views")::bigint AS chapter_views
        FROM "AnalyticsWorkMetric" m
        WHERE m."granularity" = 'Week'::"AnalyticsGranularity"
          AND m."chapter_id" = ANY(${idsParam})
        GROUP BY m."chapter_id"
        UNION ALL
        SELECT
          m."chapter_id",
          SUM(m."chapter_views")::bigint AS chapter_views
        FROM "AnalyticsWorkMetric" m
        CROSS JOIN roll_bounds rb
        WHERE m."granularity" = 'Day'::"AnalyticsGranularity"
          AND m."chapter_id" = ANY(${idsParam})
          AND (rb.w_end IS NULL OR m."bucket_start" >= rb.w_end)
        GROUP BY m."chapter_id"
        UNION ALL
        SELECT
          m."chapter_id",
          SUM(m."chapter_views")::bigint AS chapter_views
        FROM "AnalyticsWorkMetric" m
        CROSS JOIN roll_bounds rb
        WHERE m."granularity" = 'Hour'::"AnalyticsGranularity"
          AND m."chapter_id" = ANY(${idsParam})
          AND (rb.d_end IS NULL OR m."bucket_start" >= rb.d_end)
        GROUP BY m."chapter_id"
      )
      SELECT
        "chapter_id"::integer AS "chapterId",
        SUM(chapter_views)::float8 AS "chapterViewCount"
      FROM chapter_slices
      GROUP BY "chapter_id"
    `
      .returnsRow({
        chapterId: 'pg/int4@1',
        chapterViewCount: 'pg/float8@1',
      })
      .build();

    return this.db.query(plan);
  }

  /** 对作品与热搜两张表取 GREATEST 探得统一水位，避免单表空流量导致另一表水位滞后。 */
  async loadRollupWatermarksInTx(tx: DbTransactionClient): Promise<RollupWatermarks> {
    const plan = tx.raw.sql`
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
    `
      .returnsRow({
        max_hour_start: { codecId: 'pg/timestamptz-date@1', nullable: true },
        max_day_start: { codecId: 'pg/timestamptz-date@1', nullable: true },
        max_week_start: { codecId: 'pg/timestamptz-date@1', nullable: true },
      })
      .build();
    const rows = await tx.query(plan);
    const row = rows[0];
    const compactedWeekEnd = row?.max_week_start
      ? new Date(row.max_week_start.getTime() + WEEK_MS)
      : null;
    const rawDayEnd = row?.max_day_start ? new Date(row.max_day_start.getTime() + DAY_MS) : null;
    return {
      lastHourEnd: row?.max_hour_start ? new Date(row.max_hour_start.getTime() + HOUR_MS) : null,
      // 若已归档自然周末尾几天全零流量，MAX(Day)+1d 会落后于 MAX(Week)+7d，取较大值防重复空扫。
      compactedDayEnd: maxDate(rawDayEnd, compactedWeekEnd),
      compactedWeekEnd,
    };
  }

  async findEarliestEventBeforeInTx(
    tx: DbTransactionClient,
    beforeEnd: Date,
  ): Promise<Date | null> {
    const plan = tx.raw.sql`
      SELECT MIN("received_at") AS min_at
      FROM "AnalyticsEvent"
      WHERE "received_at" < ${pgDateParam(beforeEnd)}
    `
      .returnsRow({ min_at: { codecId: 'pg/timestamptz-date@1', nullable: true } })
      .build();
    const rows = await tx.query(plan);
    return rows[0]?.min_at ?? null;
  }

  async findEarliestBucketBeforeInTx(
    tx: DbTransactionClient,
    granularity: Models.public_AnalyticsWorkMetric['granularity'],
    beforeEnd: Date,
  ): Promise<Date | null> {
    const beforeEndParam = pgDateParam(beforeEnd);
    const plan = tx.raw.sql`
      SELECT LEAST(
        (SELECT MIN("bucket_start") FROM "AnalyticsWorkMetric" WHERE "granularity" = ${granularity}::"AnalyticsGranularity" AND "bucket_start" < ${beforeEndParam}),
        (SELECT MIN("bucket_start") FROM "AnalyticsKeywordMetric" WHERE "granularity" = ${granularity}::"AnalyticsGranularity" AND "bucket_start" < ${beforeEndParam})
      ) AS min_at
    `
      .returnsRow({ min_at: { codecId: 'pg/timestamptz-date@1', nullable: true } })
      .build();
    const rows = await tx.query(plan);
    return rows[0]?.min_at ?? null;
  }

  async countDistinctWorksInBucketInTx(
    tx: DbTransactionClient,
    granularity: Models.public_AnalyticsWorkMetric['granularity'],
    bucketStart: Date,
  ): Promise<number> {
    const plan = tx.raw.sql`
      SELECT COUNT(DISTINCT "work_id")::integer AS count
      FROM "AnalyticsWorkMetric"
      WHERE "granularity" = ${granularity}::"AnalyticsGranularity"
        AND "bucket_start" = ${pgDateParam(bucketStart)}
    `
      .returnsRow({ count: 'pg/int4@1' })
      .build();
    const rows = await tx.query(plan);
    return rows[0]?.count ?? 0;
  }

  /** 找出区间内 chapter_complete 对应的首次 chapter_view 落在 rangeStart 之前的历史小时，供完读率回补。 */
  async findLateCompletedHoursInTx(
    tx: DbTransactionClient,
    rangeStart: Date,
    rangeEnd: Date,
  ): Promise<Array<Date>> {
    const rangeStartParam = pgDateParam(rangeStart);
    const rangeEndParam = pgDateParam(rangeEnd);
    const plan = tx.raw.sql`
      SELECT DISTINCT date_trunc('hour', s.first_at) AS touched_hour
      FROM (
        SELECT DISTINCT
          c.reading_attempt_id,
          c.reading_session_id,
          c.work_id,
          c.chapter_id
        FROM "AnalyticsEvent" c
        WHERE c.received_at >= ${rangeStartParam}
          AND c.received_at < ${rangeEndParam}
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
      ) s ON s.first_at < ${rangeStartParam}
    `
      .returnsRow({ touched_hour: 'pg/timestamptz-date@1' })
      .build();
    const rows = await tx.query(plan);
    return rows.map((row) => row.touched_hour);
  }

  /** 在单事务内按 [rangeStart, rangeEnd) 幂等重算 Hour 行，并直接派生公开端 24h 热榜表 WorkHourlyMetric。 */
  async materializeHoursRangeInTx(
    tx: DbTransactionClient,
    rangeStart: Date,
    rangeEnd: Date,
    updatedAt: Date,
  ): Promise<void> {
    if (rangeStart.getTime() >= rangeEnd.getTime()) return;

    const hourGranularity = tx.nativeEnums.public.AnalyticsGranularity.members.Hour;
    await tx.orm.public.AnalyticsWorkMetric.where((m) =>
      and(
        m.granularity.eq(hourGranularity),
        m.bucket_start.gte(rangeStart),
        m.bucket_start.lt(rangeEnd),
      ),
    ).deleteAndCount();
    await tx.orm.public.AnalyticsKeywordMetric.where((m) =>
      and(
        m.granularity.eq(hourGranularity),
        m.bucket_start.gte(rangeStart),
        m.bucket_start.lt(rangeEnd),
      ),
    ).deleteAndCount();
    await tx.orm.public.WorkHourlyMetric.where((m) =>
      and(m.stat_hour.gte(rangeStart), m.stat_hour.lt(rangeEnd)),
    ).deleteAndCount();

    const rangeStartParam = pgDateParam(rangeStart);
    const rangeEndParam = pgDateParam(rangeEnd);
    const updatedAtParam = pgDateParam(updatedAt);

    await tx.execute(
      tx.raw.sql`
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
          ${updatedAtParam}
        FROM (${buildRawWorkMetricRowsSql(rangeStart, rangeEnd)}) raw
      `
        .affectedCount()
        .build(),
    );

    await tx.execute(
      tx.raw.sql`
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
          ${updatedAtParam}
        FROM "AnalyticsWorkMetric"
        WHERE "granularity" = 'Hour'::"AnalyticsGranularity"
          AND "bucket_start" >= ${rangeStartParam}
          AND "bucket_start" < ${rangeEndParam}
        GROUP BY "bucket_start", "work_id"
        HAVING SUM("detail_views") > 0
            OR SUM("chapter_views") > 0
            OR SUM("chapter_completions") > 0
      `
        .affectedCount()
        .build(),
    );

    await tx.execute(
      tx.raw.sql`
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
          ${updatedAtParam}
        FROM (${buildRawKeywordRowsSql(rangeStart, rangeEnd)}) raw
      `
        .affectedCount()
        .build(),
    );
  }

  /** 纯预聚合集合化上卷（Hour -> Day 或 Day -> Week），按站点时区对齐桶边界且完全不扫原始明细表。 */
  async rollupFromLowerInTx(
    tx: DbTransactionClient,
    target: 'Day' | 'Week',
    rangeStart: Date,
    rangeEnd: Date,
    updatedAt: Date,
  ): Promise<void> {
    if (rangeStart.getTime() >= rangeEnd.getTime()) return;

    const granularity = tx.nativeEnums.public.AnalyticsGranularity.members;
    const targetGranularity = target === 'Day' ? granularity.Day : granularity.Week;
    const sourceGranularity = target === 'Day' ? granularity.Hour : granularity.Day;
    const truncUnit = target === 'Day' ? sqlFragment`'day'` : sqlFragment`'week'`;

    await tx.orm.public.AnalyticsWorkMetric.where((m) =>
      and(
        m.granularity.eq(targetGranularity),
        m.bucket_start.gte(rangeStart),
        m.bucket_start.lt(rangeEnd),
      ),
    ).deleteAndCount();
    await tx.orm.public.AnalyticsKeywordMetric.where((m) =>
      and(
        m.granularity.eq(targetGranularity),
        m.bucket_start.gte(rangeStart),
        m.bucket_start.lt(rangeEnd),
      ),
    ).deleteAndCount();

    const rangeStartParam = pgDateParam(rangeStart);
    const rangeEndParam = pgDateParam(rangeEnd);
    const updatedAtParam = pgDateParam(updatedAt);

    await tx.execute(
      tx.raw.sql`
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
          ${updatedAtParam}
        FROM "AnalyticsWorkMetric" m
        WHERE m."granularity" = ${sourceGranularity}::"AnalyticsGranularity"
          AND m."bucket_start" >= ${rangeStartParam}
          AND m."bucket_start" < ${rangeEndParam}
        GROUP BY 2, 3, 4
      `
        .affectedCount()
        .build(),
    );

    await tx.execute(
      tx.raw.sql`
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
          ${updatedAtParam}
        FROM "AnalyticsKeywordMetric" m
        WHERE m."granularity" = ${sourceGranularity}::"AnalyticsGranularity"
          AND m."bucket_start" >= ${rangeStartParam}
          AND m."bucket_start" < ${rangeEndParam}
        GROUP BY 2, 3
      `
        .affectedCount()
        .build(),
    );
  }
}
