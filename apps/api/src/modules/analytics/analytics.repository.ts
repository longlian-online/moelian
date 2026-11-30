import { Inject, Injectable } from '@nestjs/common';

import type {
  AdminAnalyticsChaptersQuery,
  AdminAnalyticsQuery,
  AdminAnalyticsWorksQuery,
  AnalyticsChapterSortKey,
  AnalyticsWorkSortKey,
} from '@moelian/contracts/admin';
import { beijingDayStart, DAY_MS } from '@moelian/contracts/common';
import type { ContentType, DbClient } from '@moelian/db';
import { Prisma, Status } from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';

export interface AnalyticsEventInsert {
  readonly eventId: string;
  readonly eventType: string;
  readonly workId: number | null;
  readonly chapterId: number | null;
  readonly readingAttemptId: string | null;
  readonly readingSessionId: string | null;
  readonly properties: Record<string, string | number | boolean>;
}

export interface MetricRow {
  readonly detailViews: number;
  readonly chapterViews: number;
  readonly completions: number;
  readonly attempts: number;
  readonly completedAttempts: number;
  readonly shareClicks: number;
  readonly quoteClicks: number;
}

export interface DailyMetricRow extends MetricRow {
  readonly date: string;
}

export interface WorkRankRow extends MetricRow {
  readonly id: number;
  readonly title: string;
  readonly contentType: ContentType;
  readonly coverKey: string | null;
  readonly completionRate: number | null;
}

export interface ChapterRankRow extends MetricRow {
  readonly id: number;
  readonly title: string;
  readonly no: number;
  readonly completionRate: number | null;
}

export interface StayRow {
  readonly date: string;
  readonly visitId: string;
  readonly durationMs: number;
}

export interface WorkVisitCount {
  viewCount: number;
  chapterViewCount: number;
}

export const analyticsBounds = (query: Pick<AdminAnalyticsQuery, 'start' | 'end'>) => ({
  start: beijingDayStart(query.start),
  end: new Date(beijingDayStart(query.end).getTime() + DAY_MS),
});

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
  no: Prisma.sql`no`,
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
  if (!sort) return Prisma.sql`priority ASC, no ASC, id ASC`;
  const dirSql = order === 'asc' ? Prisma.sql`ASC` : Prisma.sql`DESC`;
  if (sort === 'no') return Prisma.sql`no ${dirSql}, priority ASC, id ASC`;
  return Prisma.sql`${CHAPTER_SORT_COLUMNS[sort]} ${dirSql} NULLS LAST, priority ASC, no ASC, id ASC`;
};

// 分享事件的历史作品/章节 ID 保存在 properties 中，不能只按顶层 work_id 查询；
// 传入 workId 时拆出顶层 work_id 分支以命中 (work_id, received_at) 索引，并预聚合 completions 避免逐行相关子查询；
// completions 不额外加 reading_*_id IS NOT NULL（外层 LEFT JOIN 已天然排除 NULL），避免诱发 PG 误选全表 reading_session_id_idx。
const buildAnalyticsMetricsCte = (query: AdminAnalyticsQuery, workId?: number): Prisma.Sql => {
  const { start, end } = analyticsBounds(query);
  const chapterDimension = workId ? Prisma.sql`cid` : Prisma.sql`NULL::integer`;
  const attemptChapterDimension = workId ? Prisma.sql`s.cid` : Prisma.sql`NULL::integer`;
  const cidExpr = Prisma.sql`COALESCE(e.chapter_id, CASE WHEN e.properties->>'chapterId' ~ '^[1-9][0-9]{0,9}$' THEN CASE WHEN (e.properties->>'chapterId')::bigint <= 2147483647 THEN (e.properties->>'chapterId')::integer END END)`;
  const eventsCte = workId
    ? Prisma.sql`
  SELECT e.*, e.work_id AS wid, ${cidExpr} AS cid
  FROM "AnalyticsEvent" e
  WHERE e.work_id = ${workId} AND e.received_at >= ${start} AND e.received_at < ${end}
   AND e.event_type IN ('work_detail_view', 'chapter_view', 'chapter_complete', 'moelian.work_share_click', 'moelian.novel_quote_share_click')
  UNION ALL
  SELECT e.*, CAST(${workId} AS integer) AS wid, ${cidExpr} AS cid
  FROM "AnalyticsEvent" e
  WHERE e.work_id IS NULL AND e.received_at >= ${start} AND e.received_at < ${end}
   AND e.event_type IN ('moelian.work_share_click', 'moelian.novel_quote_share_click')
   AND e.properties->>'workId' = ${String(workId)}`
    : Prisma.sql`
  SELECT e.*, COALESCE(e.work_id, CASE WHEN e.properties->>'workId' ~ '^[1-9][0-9]{0,9}$' THEN CASE WHEN (e.properties->>'workId')::bigint <= 2147483647 THEN (e.properties->>'workId')::integer END END) AS wid,
   ${cidExpr} AS cid
  FROM "AnalyticsEvent" e WHERE e.received_at >= ${start} AND e.received_at < ${end}
   AND e.event_type IN ('work_detail_view', 'chapter_view', 'chapter_complete', 'moelian.work_share_click', 'moelian.novel_quote_share_click')`;

  return Prisma.sql`
 events AS (${eventsCte}
 ), scoped AS (
  SELECT e.* FROM events e JOIN "Work" w ON w.id = e.wid
  WHERE w.deleted_at IS NULL ${query.contentType ? Prisma.sql`AND w.content_type = ${query.contentType}::"ContentType"` : Prisma.empty}
   ${workId ? Prisma.sql`AND w.id = ${workId}` : Prisma.empty}
 ), starts AS (
  SELECT DISTINCT ON (reading_attempt_id, reading_session_id, wid, cid)
   * FROM scoped WHERE event_type = 'chapter_view' AND reading_attempt_id IS NOT NULL AND reading_session_id IS NOT NULL
   ORDER BY reading_attempt_id, reading_session_id, wid, cid, received_at, id
 ), completions AS (
  SELECT c.reading_attempt_id, c.reading_session_id, c.work_id, c.chapter_id, max(c.received_at) AS max_completed_at
  FROM "AnalyticsEvent" c
  WHERE c.event_type = 'chapter_complete' AND c.received_at >= ${start}
   ${workId ? Prisma.sql`AND c.work_id = ${workId}` : Prisma.empty}
  GROUP BY c.reading_attempt_id, c.reading_session_id, c.work_id, c.chapter_id
 ), rows AS (
  SELECT wid, ${chapterDimension} AS cid, to_char(received_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD') AS day,
   count(*) FILTER (WHERE event_type = 'work_detail_view') AS details,
   count(*) FILTER (WHERE event_type = 'chapter_view') AS views,
   count(*) FILTER (WHERE event_type = 'chapter_complete') AS completions,
   count(*) FILTER (WHERE event_type = 'moelian.work_share_click') AS shares,
   count(*) FILTER (WHERE event_type = 'moelian.novel_quote_share_click') AS quotes,
   0::bigint AS attempts, 0::bigint AS completed
  FROM scoped GROUP BY wid, ${chapterDimension}, day
  UNION ALL
  SELECT s.wid, ${attemptChapterDimension}, to_char(s.received_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD'), 0, 0, 0, 0, 0, count(*),
   count(*) FILTER (WHERE c.max_completed_at >= s.received_at)
  FROM starts s
  LEFT JOIN completions c
   ON c.reading_attempt_id = s.reading_attempt_id AND c.reading_session_id = s.reading_session_id
   AND c.work_id = s.wid AND c.chapter_id = s.cid
  GROUP BY s.wid, ${attemptChapterDimension}, to_char(s.received_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD')
 )`;
};

@Injectable()
export class AnalyticsRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  async existsEventById(eventId: string): Promise<boolean> {
    const existing = await this.db.analyticsEvent.findFirst({
      where: { event_id: eventId },
      select: { id: true },
    });
    return existing !== null;
  }

  async insertEvent(event: AnalyticsEventInsert, receivedAt: Date): Promise<void> {
    await this.db.analyticsEvent.create({
      data: {
        event_id: event.eventId,
        event_type: event.eventType,
        work_id: event.workId,
        chapter_id: event.chapterId,
        reading_attempt_id: event.readingAttemptId,
        reading_session_id: event.readingSessionId,
        received_at: receivedAt,
        properties: event.properties,
      },
    });
  }

  async findEnabledWorkId(id: number): Promise<number | null> {
    const work = await this.db.work.findFirst({
      where: { id, status: Status.Enable, deleted_at: null },
      select: { id: true },
    });
    return work?.id ?? null;
  }

  async findEnabledChapter(id: number): Promise<{ id: number; work_id: number } | null> {
    return this.db.chapter.findFirst({
      where: {
        id,
        status: Status.Enable,
        deleted_at: null,
        Work: { status: Status.Enable, deleted_at: null },
      },
      select: { id: true, work_id: true },
    });
  }

  async findWorkForAnalytics(
    query: AdminAnalyticsQuery,
    id: number,
  ): Promise<{ id: number; title: string; content_type: ContentType } | null> {
    return this.db.work.findFirst({
      where: {
        id,
        deleted_at: null,
        ...(query.contentType !== undefined ? { content_type: query.contentType } : {}),
      },
      select: { id: true, title: true, content_type: true },
    });
  }

  async countWorks(query: AdminAnalyticsQuery): Promise<number> {
    return this.db.work.count({
      where: {
        deleted_at: null,
        ...(query.contentType !== undefined ? { content_type: query.contentType } : {}),
      },
    });
  }

  async countChapters(workId: number): Promise<number> {
    return this.db.chapter.count({
      where: { work_id: workId, deleted_at: null },
    });
  }

  async queryDailyMetricRows(
    query: AdminAnalyticsQuery,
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
  SELECT w.id::integer AS id, w.title, w.content_type AS "contentType", r.key AS "coverKey",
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
 )
 SELECT * FROM ranked
 ORDER BY ${colSql} ${dirSql} NULLS LAST, id ASC
 LIMIT ${limit} OFFSET ${offset}
 `);
  }

  async queryChapterRankPage(
    query: AdminAnalyticsChaptersQuery,
    workId: number,
  ): Promise<Array<ChapterRankRow>> {
    const limit = query.limit ?? 10;
    const offset = ((query.page ?? 1) - 1) * limit;
    const orderSql = buildChapterOrderSql(query.sort, query.order);

    return this.db.$queryRaw<Array<ChapterRankRow>>(Prisma.sql`
 WITH ${buildAnalyticsMetricsCte(query, workId)},
 chapter_metrics AS (
  SELECT cid,
   sum(details)::float8 AS "detailViews", sum(views)::float8 AS "chapterViews", sum(completions)::float8 AS completions,
   sum(shares)::float8 AS "shareClicks", sum(quotes)::float8 AS "quoteClicks",
   sum(attempts)::float8 AS attempts, sum(completed)::float8 AS "completedAttempts"
  FROM rows WHERE cid IS NOT NULL GROUP BY cid
 ), ranked AS (
  SELECT ch.id::integer AS id, ch.title, ch.no::integer AS no, ch.priority::integer AS priority,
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
 SELECT id, title, no, "detailViews", "chapterViews", completions, attempts, "completedAttempts", "completionRate", "shareClicks", "quoteClicks"
 FROM ranked
 ORDER BY ${orderSql}
 LIMIT ${limit} OFFSET ${offset}
 `);
  }

  async queryStayRows(query: AdminAnalyticsQuery): Promise<Array<StayRow>> {
    const { start, end } = analyticsBounds(query);
    return this.db.$queryRaw<Array<StayRow>>(Prisma.sql`
 SELECT to_char(received_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD') AS date,
 properties->>'siteVisitId' AS "visitId", sum((properties->>'durationMs')::numeric)::float8 AS "durationMs"
 FROM "AnalyticsEvent" WHERE event_type = 'moelian.site_stay' AND received_at >= ${start} AND received_at < ${end}
 AND jsonb_typeof(properties->'durationMs') = 'number' AND properties->>'durationMs' ~ '^[0-9]+$'
 AND properties->>'siteVisitId' ~ '^[0-9a-fA-F-]{36}$'
 GROUP BY date, properties->>'siteVisitId'
 `);
  }

  async cumulativeWorkVisits(ids: ReadonlyArray<number>): Promise<Map<number, WorkVisitCount>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db.analyticsEvent.groupBy({
      by: ['work_id', 'event_type'],
      where: {
        work_id: { in: [...ids] },
        event_type: { in: ['work_detail_view', 'chapter_view'] },
      },
      _count: { _all: true },
    });
    const result = new Map<number, WorkVisitCount>(
      ids.map((id) => [id, { viewCount: 0, chapterViewCount: 0 }]),
    );
    for (const row of rows) {
      if (row.work_id === null) continue;
      const count = result.get(row.work_id);
      if (count) {
        if (row.event_type === 'chapter_view') {
          count.chapterViewCount = row._count._all;
        } else {
          count.viewCount = row._count._all;
        }
      }
    }
    return result;
  }

  async cumulativeChapterVisits(ids: ReadonlyArray<number>): Promise<Map<number, number>> {
    if (ids.length === 0) return new Map();
    const rows = await this.db.analyticsEvent.groupBy({
      by: ['chapter_id'],
      where: {
        chapter_id: { in: [...ids] },
        event_type: 'chapter_view',
      },
      _count: { _all: true },
    });
    const result = new Map<number, number>();
    for (const row of rows) {
      if (row.chapter_id !== null) {
        result.set(row.chapter_id, row._count._all);
      }
    }
    return result;
  }
}
