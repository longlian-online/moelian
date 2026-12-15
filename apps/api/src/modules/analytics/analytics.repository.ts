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
import { DAY_MS, SITE_TIME_ZONE, siteDayRange } from '@moelian/contracts/common';
import type { SortOrder } from '@moelian/contracts/common';
import type { DbClient } from '@moelian/db';
import { Prisma } from '@moelian/db';

export const ANALYTICS_WORK_SELECT = {
  id: true,
  title: true,
  content_type: true,
  length_type: true,
} satisfies Prisma.WorkSelect;

export type AnalyticsWorkHeader = Prisma.WorkGetPayload<{
  select: typeof ANALYTICS_WORK_SELECT;
}>;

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

const WORK_SORT_COLUMNS: Record<AnalyticsWorkSortKey, Prisma.Sql> = {
  title: Prisma.sql`title`,
  contentType: Prisma.sql`"contentType"`,
  detailViews: Prisma.sql`"detailViews"`,
  chapterViews: Prisma.sql`"chapterViews"`,
  completionRate: Prisma.sql`"completionRate"`,
  shareClicks: Prisma.sql`"shareClicks"`,
  quoteClicks: Prisma.sql`"quoteClicks"`,
};

const CHAPTER_SORT_COLUMNS: Record<AnalyticsChapterSortKey, Prisma.Sql> = {
  sortOrder: Prisma.sql`"sortOrder"`,
  title: Prisma.sql`title`,
  chapterViews: Prisma.sql`"chapterViews"`,
  completions: Prisma.sql`completions`,
  completionRate: Prisma.sql`"completionRate"`,
  quoteClicks: Prisma.sql`"quoteClicks"`,
};

const buildChapterOrderSql = (
  sort?: AnalyticsChapterSortKey,
  order?: 'asc' | 'desc',
): Prisma.Sql => {
  if (!sort) return Prisma.sql`"sortOrder" ASC, id ASC`;
  const dirSql = order === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  if (sort === 'sortOrder') return Prisma.sql`"sortOrder" ${dirSql}, id ASC`;
  return Prisma.sql`${CHAPTER_SORT_COLUMNS[sort]} ${dirSql} NULLS LAST, "sortOrder" ASC, id ASC`;
};

const buildRangeWeekSpanSql = (table: Prisma.Sql, start: Date, end: Date): Prisma.Sql => {
  const maxWeekStart = new Date(end.getTime() - 7 * DAY_MS);
  return Prisma.sql`
    SELECT
      MIN("bucket_start") AS w_start,
      MAX("bucket_start") + INTERVAL '7 days' AS w_end
    FROM ${table}
    WHERE "granularity" = 'Week'::"AnalyticsGranularity"
      AND "bucket_start" >= ${start}
      AND "bucket_start" <= ${maxWeekStart}
  `;
};

const buildDayCutoffSql = (table: Prisma.Sql): Prisma.Sql => Prisma.sql`
  SELECT GREATEST(
    (SELECT MAX("bucket_start") + INTERVAL '7 days'
     FROM ${table}
     WHERE "granularity" = 'Week'::"AnalyticsGranularity"),
    (SELECT MAX("bucket_start") + INTERVAL '1 day'
     FROM ${table}
     WHERE "granularity" = 'Day'::"AnalyticsGranularity")
  ) AS d_end
`;

const buildAllTimeRollBoundsSql = (table: Prisma.Sql): Prisma.Sql => Prisma.sql`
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

const buildRangeWorkMetricSlicesSql = (start: Date, end: Date, workId?: number): Prisma.Sql => {
  const workFilter = workId ? Prisma.sql`AND m."work_id" = ${workId}` : Prisma.empty;
  return Prisma.sql`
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
      AND m."bucket_start" >= ${start}
      AND m."bucket_start" < COALESCE(ws.w_start, ${end})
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
      AND m."bucket_start" < ${end}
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
      AND m."bucket_start" >= GREATEST(${start}, COALESCE(dc.d_end, ${start}))
      AND m."bucket_start" < ${end}
      ${workFilter}
  `;
};

const buildAllTimeWorkVisitSlicesSql = (workIds: Array<number>): Prisma.Sql => Prisma.sql`
  SELECT
    m."work_id",
    SUM(m."detail_views")::bigint AS detail_views,
    SUM(m."chapter_views")::bigint AS chapter_views
  FROM "AnalyticsWorkMetric" m
  WHERE m."granularity" = 'Week'::"AnalyticsGranularity"
    AND m."work_id" = ANY(${workIds}::integer[])
  GROUP BY m."work_id"
  UNION ALL
  SELECT
    m."work_id",
    SUM(m."detail_views")::bigint AS detail_views,
    SUM(m."chapter_views")::bigint AS chapter_views
  FROM "AnalyticsWorkMetric" m
  CROSS JOIN roll_bounds rb
  WHERE m."granularity" = 'Day'::"AnalyticsGranularity"
    AND m."work_id" = ANY(${workIds}::integer[])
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
    AND m."work_id" = ANY(${workIds}::integer[])
    AND (rb.d_end IS NULL OR m."bucket_start" >= rb.d_end)
  GROUP BY m."work_id"
`;

@Injectable()
export class AnalyticsRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  /** 已归档自然日直接读 Day，尚未归档至 Day 的近期整点读 >= d_end 的 Hour，零重叠输出按日趋势。 */
  async queryDailyMetricRows(
    query: AdminAnalyticsOverviewQuery,
    workId?: number,
  ): Promise<Array<DailyMetricRow>> {
    const { start, end } = siteDayRange(query.start, query.end);
    const workFilter = workId ? Prisma.sql`AND m."work_id" = ${workId}` : Prisma.empty;

    return this.db.$queryRaw<Array<DailyMetricRow>>(Prisma.sql`
      WITH day_cutoff AS (
        ${buildDayCutoffSql(Prisma.sql`"AnalyticsWorkMetric"`)}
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
          AND m."bucket_start" >= ${start}
          AND m."bucket_start" < ${end}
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
          AND m."bucket_start" >= GREATEST(${start}, COALESCE(dc.d_end, ${start}))
          AND m."bucket_start" < ${end}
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
        ${query.contentType ? Prisma.sql`AND w.content_type = ${query.contentType}::"ContentType"` : Prisma.empty}
        ${query.lengthType ? Prisma.sql`AND w.length_type = ${query.lengthType}::"LengthType"` : Prisma.empty}
      GROUP BY 1
    `);
  }

  async queryHotKeywords(query: AdminAnalyticsDateRangeQuery): Promise<Array<AnalyticsHotKeyword>> {
    const { start, end } = siteDayRange(query.start, query.end);

    return this.db.$queryRaw<Array<AnalyticsHotKeyword>>(Prisma.sql`
      WITH week_span AS (
        ${buildRangeWeekSpanSql(Prisma.sql`"AnalyticsKeywordMetric"`, start, end)}
      ),
      day_cutoff AS (
        ${buildDayCutoffSql(Prisma.sql`"AnalyticsKeywordMetric"`)}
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
          AND m."bucket_start" >= ${start}
          AND m."bucket_start" < COALESCE(ws.w_start, ${end})
        UNION ALL
        SELECT m."norm_keyword", m."display_keyword", m."search_count"
        FROM "AnalyticsKeywordMetric" m
        CROSS JOIN week_span ws
        WHERE m."granularity" = 'Day'::"AnalyticsGranularity"
          AND ws.w_start IS NOT NULL
          AND m."bucket_start" >= ws.w_end
          AND m."bucket_start" < ${end}
        UNION ALL
        SELECT m."norm_keyword", m."display_keyword", m."search_count"
        FROM "AnalyticsKeywordMetric" m
        CROSS JOIN day_cutoff dc
        WHERE m."granularity" = 'Hour'::"AnalyticsGranularity"
          AND m."bucket_start" >= GREATEST(${start}, COALESCE(dc.d_end, ${start}))
          AND m."bucket_start" < ${end}
      )
      SELECT
        MIN("display_keyword") AS keyword,
        SUM("search_count")::integer AS count
      FROM keyword_slices
      GROUP BY "norm_keyword"
      ORDER BY count DESC, "norm_keyword" ASC
      LIMIT 10
    `);
  }

  async queryWorkRankPage(query: AdminAnalyticsWorksQuery): Promise<Array<WorkRankRow>> {
    const { start, end } = siteDayRange(query.start, query.end);
    const limit = query.limit ?? 10;
    const offset = ((query.page ?? 1) - 1) * limit;
    const colSql = WORK_SORT_COLUMNS[query.sort ?? 'chapterViews'];
    const dirSql = query.order === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;

    return this.db.$queryRaw<Array<WorkRankRow>>(Prisma.sql`
      WITH week_span AS (
        ${buildRangeWeekSpanSql(Prisma.sql`"AnalyticsWorkMetric"`, start, end)}
      ),
      day_cutoff AS (
        ${buildDayCutoffSql(Prisma.sql`"AnalyticsWorkMetric"`)}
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
          ${query.contentType ? Prisma.sql`AND w.content_type = ${query.contentType}::"ContentType"` : Prisma.empty}
          ${query.lengthType ? Prisma.sql`AND w.length_type = ${query.lengthType}::"LengthType"` : Prisma.empty}
      )
      SELECT * FROM ranked
      ORDER BY ${colSql} ${dirSql} NULLS LAST, id ASC
      LIMIT ${limit} OFFSET ${offset}
    `);
  }

  async queryChapterRankPage(
    query: AdminAnalyticsChaptersQuery,
    workId: number,
  ): Promise<Array<AnalyticsChapterRankItem>> {
    const { start, end } = siteDayRange(query.start, query.end);
    const limit = query.limit ?? 10;
    const offset = ((query.page ?? 1) - 1) * limit;
    const orderSql = buildChapterOrderSql(query.sort, query.order);

    return this.db.$queryRaw<Array<AnalyticsChapterRankItem>>(Prisma.sql`
      WITH week_span AS (
        ${buildRangeWeekSpanSql(Prisma.sql`"AnalyticsWorkMetric"`, start, end)}
      ),
      day_cutoff AS (
        ${buildDayCutoffSql(Prisma.sql`"AnalyticsWorkMetric"`)}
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
    `);
  }

  async queryWorkVisitCounts(workIds: Array<number>): Promise<Array<RankedWorkMetricRow>> {
    if (workIds.length === 0) return [];

    return this.db.$queryRaw<Array<RankedWorkMetricRow>>(Prisma.sql`
      WITH roll_bounds AS (
        ${buildAllTimeRollBoundsSql(Prisma.sql`"AnalyticsWorkMetric"`)}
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
    `);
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
        ? Prisma.sql`COALESCE(m.detail_views, 0)`
        : Prisma.sql`COALESCE(m.chapter_views, 0)`;
    const dirSql = params.order === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;

    return this.db.$queryRaw<Array<RankedWorkMetricRow>>(Prisma.sql`
      WITH roll_bounds AS (
        ${buildAllTimeRollBoundsSql(Prisma.sql`"AnalyticsWorkMetric"`)}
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
      FROM unnest(${params.candidateIds}::integer[]) AS c(id)
      LEFT JOIN totals m ON m."work_id" = c.id
      ORDER BY ${orderCol} ${dirSql}, c.id DESC
      LIMIT ${params.take} OFFSET ${params.skip}
    `);
  }

  async queryChapterVisitCounts(chapterIds: Array<number>): Promise<Array<ChapterVisitCountRow>> {
    if (chapterIds.length === 0) return [];

    return this.db.$queryRaw<Array<ChapterVisitCountRow>>(Prisma.sql`
      WITH roll_bounds AS (
        ${buildAllTimeRollBoundsSql(Prisma.sql`"AnalyticsWorkMetric"`)}
      ),
      chapter_slices AS (
        SELECT
          m."chapter_id",
          SUM(m."chapter_views")::bigint AS chapter_views
        FROM "AnalyticsWorkMetric" m
        WHERE m."granularity" = 'Week'::"AnalyticsGranularity"
          AND m."chapter_id" = ANY(${chapterIds}::integer[])
        GROUP BY m."chapter_id"
        UNION ALL
        SELECT
          m."chapter_id",
          SUM(m."chapter_views")::bigint AS chapter_views
        FROM "AnalyticsWorkMetric" m
        CROSS JOIN roll_bounds rb
        WHERE m."granularity" = 'Day'::"AnalyticsGranularity"
          AND m."chapter_id" = ANY(${chapterIds}::integer[])
          AND (rb.w_end IS NULL OR m."bucket_start" >= rb.w_end)
        GROUP BY m."chapter_id"
        UNION ALL
        SELECT
          m."chapter_id",
          SUM(m."chapter_views")::bigint AS chapter_views
        FROM "AnalyticsWorkMetric" m
        CROSS JOIN roll_bounds rb
        WHERE m."granularity" = 'Hour'::"AnalyticsGranularity"
          AND m."chapter_id" = ANY(${chapterIds}::integer[])
          AND (rb.d_end IS NULL OR m."bucket_start" >= rb.d_end)
        GROUP BY m."chapter_id"
      )
      SELECT
        "chapter_id"::integer AS "chapterId",
        SUM(chapter_views)::float8 AS "chapterViewCount"
      FROM chapter_slices
      GROUP BY "chapter_id"
    `);
  }
}
