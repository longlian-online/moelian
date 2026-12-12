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
import { MAX_INT32, SITE_TIME_ZONE, siteDayRange } from '@moelian/contracts/common';
import type { SortOrder } from '@moelian/contracts/common';
import {
  CUSTOM_ANALYTICS_EVENT_CODES,
  SHARE_ANALYTICS_EVENT_CODES,
  WORK_ANALYTICS_EVENT_TYPE_LIST,
  WORK_ANALYTICS_EVENT_TYPES,
} from '@moelian/contracts/public';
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

export interface StayRow {
  date: string;
  visitId: string;
  durationMs: number;
}

export type WorkVisitCount = Pick<AdminWorkListItem, 'viewCount' | 'chapterViewCount'>;

export type RankedWorkMetricRow = Pick<AdminWorkListItem, 'id' | 'viewCount' | 'chapterViewCount'>;

export const WORK_VISIT_EVENT_TYPES: ReadonlyArray<string> = [
  WORK_ANALYTICS_EVENT_TYPES.detail,
  WORK_ANALYTICS_EVENT_TYPES.chapter,
];

const WORK_METRIC_EVENT_TYPES: ReadonlyArray<string> = [
  ...WORK_ANALYTICS_EVENT_TYPE_LIST,
  ...SHARE_ANALYTICS_EVENT_CODES,
];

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

// 分享事件兼容 properties 中的历史 ID，拆分支以命中 (work_id, received_at) 索引；
// completions 预聚合并省略 reading_*_id IS NOT NULL（LEFT JOIN 已排除），防 PG 误选全表 session 索引。
const buildAnalyticsMetricsCte = (
  query: AdminAnalyticsOverviewQuery,
  workId?: number,
): Prisma.Sql => {
  const { start, end } = siteDayRange(query.start, query.end);
  const chapterDimension = workId ? Prisma.sql`cid` : Prisma.sql`NULL::integer`;
  const attemptChapterDimension = workId ? Prisma.sql`s.cid` : Prisma.sql`NULL::integer`;
  const cidExpr = Prisma.sql`COALESCE(e.chapter_id, CASE WHEN e.properties->>'chapterId' ~ '^[1-9][0-9]{0,9}$' THEN CASE WHEN (e.properties->>'chapterId')::bigint <= ${MAX_INT32} THEN (e.properties->>'chapterId')::integer END END)`;
  const allMetricEvents = [...WORK_METRIC_EVENT_TYPES];
  const shareEvents = [...SHARE_ANALYTICS_EVENT_CODES];
  const eventsCte = workId
    ? Prisma.sql`
  SELECT e.*, e.work_id AS wid, ${cidExpr} AS cid
  FROM "AnalyticsEvent" e
  WHERE e.work_id = ${workId} AND e.received_at >= ${start} AND e.received_at < ${end}
   AND e.event_type = ANY(${allMetricEvents}::text[])
  UNION ALL
  SELECT e.*, CAST(${workId} AS integer) AS wid, ${cidExpr} AS cid
  FROM "AnalyticsEvent" e
  WHERE e.work_id IS NULL AND e.received_at >= ${start} AND e.received_at < ${end}
   AND e.event_type = ANY(${shareEvents}::text[])
   AND e.properties->>'workId' = ${String(workId)}`
    : Prisma.sql`
  SELECT e.*, COALESCE(e.work_id, CASE WHEN e.properties->>'workId' ~ '^[1-9][0-9]{0,9}$' THEN CASE WHEN (e.properties->>'workId')::bigint <= ${MAX_INT32} THEN (e.properties->>'workId')::integer END END) AS wid,
   ${cidExpr} AS cid
  FROM "AnalyticsEvent" e WHERE e.received_at >= ${start} AND e.received_at < ${end}
   AND e.event_type = ANY(${allMetricEvents}::text[])`;

  return Prisma.sql`
 events AS (${eventsCte}
 ), scoped AS (
  SELECT e.* FROM events e JOIN "Work" w ON w.id = e.wid
  WHERE w.deleted_at IS NULL
   ${query.contentType ? Prisma.sql`AND w.content_type = ${query.contentType}::"ContentType"` : Prisma.empty}
   ${query.lengthType ? Prisma.sql`AND w.length_type = ${query.lengthType}::"LengthType"` : Prisma.empty}
   ${workId ? Prisma.sql`AND w.id = ${workId}` : Prisma.empty}
 ), starts AS (
  SELECT DISTINCT ON (reading_attempt_id, reading_session_id, wid, cid)
   * FROM scoped WHERE event_type = ${WORK_ANALYTICS_EVENT_TYPES.chapter} AND reading_attempt_id IS NOT NULL AND reading_session_id IS NOT NULL
   ORDER BY reading_attempt_id, reading_session_id, wid, cid, received_at, id
 ), completions AS (
  SELECT c.reading_attempt_id, c.reading_session_id, c.work_id, c.chapter_id, max(c.received_at) AS max_completed_at
  FROM "AnalyticsEvent" c
  WHERE c.event_type = ${WORK_ANALYTICS_EVENT_TYPES.chapter_complete} AND c.received_at >= ${start}
   ${workId ? Prisma.sql`AND c.work_id = ${workId}` : Prisma.empty}
  GROUP BY c.reading_attempt_id, c.reading_session_id, c.work_id, c.chapter_id
 ), rows AS (
  SELECT wid, ${chapterDimension} AS cid, to_char(received_at AT TIME ZONE ${SITE_TIME_ZONE}, 'YYYY-MM-DD') AS day,
   count(*) FILTER (WHERE event_type = ${WORK_ANALYTICS_EVENT_TYPES.detail}) AS details,
   count(*) FILTER (WHERE event_type = ${WORK_ANALYTICS_EVENT_TYPES.chapter}) AS views,
   count(*) FILTER (WHERE event_type = ${WORK_ANALYTICS_EVENT_TYPES.chapter_complete}) AS completions,
   count(*) FILTER (WHERE event_type = ${CUSTOM_ANALYTICS_EVENT_CODES.workShareClick}) AS shares,
   count(*) FILTER (WHERE event_type = ${CUSTOM_ANALYTICS_EVENT_CODES.novelQuoteShareClick}) AS quotes,
   0::bigint AS attempts, 0::bigint AS completed
  FROM scoped GROUP BY wid, ${chapterDimension}, day
  UNION ALL
  SELECT s.wid, ${attemptChapterDimension}, to_char(s.received_at AT TIME ZONE ${SITE_TIME_ZONE}, 'YYYY-MM-DD') AS day, 0, 0, 0, 0, 0, count(*),
   count(*) FILTER (WHERE c.max_completed_at >= s.received_at)
  FROM starts s
  LEFT JOIN completions c
   ON c.reading_attempt_id = s.reading_attempt_id AND c.reading_session_id = s.reading_session_id
   AND c.work_id = s.wid AND c.chapter_id = s.cid
  GROUP BY s.wid, ${attemptChapterDimension}, day
 )`;
};

@Injectable()
export class AnalyticsRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async queryDailyMetricRows(
    query: AdminAnalyticsOverviewQuery,
    workId?: number,
  ): Promise<Array<DailyMetricRow>> {
    return this.db.$queryRaw<Array<DailyMetricRow>>(Prisma.sql`
 WITH ${buildAnalyticsMetricsCte(query, workId)}
 SELECT day AS date,
  sum(details)::float8 AS "detailViews", sum(views)::float8 AS "chapterViews", sum(completions)::float8 AS completions,
  sum(shares)::float8 AS "shareClicks", sum(quotes)::float8 AS "quoteClicks",
  sum(attempts)::float8 AS attempts, sum(completed)::float8 AS "completedAttempts"
 FROM rows GROUP BY day
 `);
  }

  async queryHotKeywords(query: AdminAnalyticsDateRangeQuery): Promise<Array<AnalyticsHotKeyword>> {
    const { start, end } = siteDayRange(query.start, query.end);
    return this.db.$queryRaw<Array<AnalyticsHotKeyword>>(Prisma.sql`
 WITH raw AS (
  SELECT TRIM(properties->>'keyword') AS kw
  FROM "AnalyticsEvent"
  WHERE event_type = ${CUSTOM_ANALYTICS_EVENT_CODES.searchSubmit}
   AND received_at >= ${start}
   AND received_at < ${end}
   AND NULLIF(TRIM(properties->>'keyword'), '') IS NOT NULL
 )
 SELECT MIN(kw) AS keyword, count(*)::integer AS count
 FROM raw
 GROUP BY LOWER(kw)
 ORDER BY count DESC, LOWER(MIN(kw)) ASC
 LIMIT 10
 `);
  }

  async queryWorkRankPage(query: AdminAnalyticsWorksQuery): Promise<Array<WorkRankRow>> {
    const limit = query.limit ?? 10;
    const offset = ((query.page ?? 1) - 1) * limit;
    const colSql = WORK_SORT_COLUMNS[query.sort ?? 'chapterViews'];
    const dirSql = query.order === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;

    return this.db.$queryRaw<Array<WorkRankRow>>(Prisma.sql`
 WITH ${buildAnalyticsMetricsCte(query)},
 work_metrics AS (
  SELECT wid,
   sum(details)::float8 AS "detailViews", sum(views)::float8 AS "chapterViews", sum(completions)::float8 AS completions,
   sum(shares)::float8 AS "shareClicks", sum(quotes)::float8 AS "quoteClicks",
   sum(attempts)::float8 AS attempts, sum(completed)::float8 AS "completedAttempts"
  FROM rows GROUP BY wid
 ), ranked AS (
  SELECT w.id::integer AS id, w.title, w.content_type AS "contentType", w.length_type AS "lengthType", r.key AS "coverKey",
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
    const limit = query.limit ?? 10;
    const offset = ((query.page ?? 1) - 1) * limit;
    const orderSql = buildChapterOrderSql(query.sort, query.order);

    return this.db.$queryRaw<Array<AnalyticsChapterRankItem>>(Prisma.sql`
 WITH ${buildAnalyticsMetricsCte(query, workId)},
 chapter_metrics AS (
  SELECT cid,
   sum(details)::float8 AS "detailViews", sum(views)::float8 AS "chapterViews", sum(completions)::float8 AS completions,
   sum(shares)::float8 AS "shareClicks", sum(quotes)::float8 AS "quoteClicks",
   sum(attempts)::float8 AS attempts, sum(completed)::float8 AS "completedAttempts"
  FROM rows WHERE cid IS NOT NULL GROUP BY cid
 ), ranked AS (
  SELECT ch.id::integer AS id, ch.title, ch.sort_order::integer AS "sortOrder",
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

  async queryStayRows(query: AdminAnalyticsDateRangeQuery): Promise<Array<StayRow>> {
    const { start, end } = siteDayRange(query.start, query.end);
    return this.db.$queryRaw<Array<StayRow>>(Prisma.sql`
 SELECT to_char(received_at AT TIME ZONE ${SITE_TIME_ZONE}, 'YYYY-MM-DD') AS date,
 properties->>'siteVisitId' AS "visitId", sum((properties->>'durationMs')::numeric)::float8 AS "durationMs"
 FROM "AnalyticsEvent" WHERE event_type = ${CUSTOM_ANALYTICS_EVENT_CODES.siteStay} AND received_at >= ${start} AND received_at < ${end}
 AND jsonb_typeof(properties->'durationMs') = 'number' AND properties->>'durationMs' ~ '^[0-9]+$'
 AND properties->>'siteVisitId' ~ '^[0-9a-fA-F-]{36}$'
 GROUP BY date, properties->>'siteVisitId'
 `);
  }

  /** 按 AnalyticsEvent 实时累计口径对候选作品集单次排序分页，同时带回双计数避免二次聚合。 */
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
    const visitEvents = [...WORK_VISIT_EVENT_TYPES];

    return this.db.$queryRaw<Array<RankedWorkMetricRow>>(Prisma.sql`
      SELECT
        c.id::integer AS id,
        COALESCE(m.detail_views, 0)::float8 AS "viewCount",
        COALESCE(m.chapter_views, 0)::float8 AS "chapterViewCount"
      FROM unnest(${params.candidateIds}::integer[]) AS c(id)
      LEFT JOIN (
        SELECT "work_id",
          count(*) FILTER (WHERE "event_type" = ${WORK_ANALYTICS_EVENT_TYPES.detail}) AS detail_views,
          count(*) FILTER (WHERE "event_type" = ${WORK_ANALYTICS_EVENT_TYPES.chapter}) AS chapter_views
        FROM "AnalyticsEvent"
        WHERE "work_id" = ANY(${params.candidateIds}::integer[])
          AND "event_type" = ANY(${visitEvents}::text[])
        GROUP BY "work_id"
      ) m ON m."work_id" = c.id
      ORDER BY ${orderCol} ${dirSql}, c.id DESC
      LIMIT ${params.take} OFFSET ${params.skip}
    `);
  }
}
