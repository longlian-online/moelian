import { beijingDayStart, DAY_MS } from '#shared/beijingDate';
import type { AnalyticsQuery } from '#shared/dto/admin/analytics';
import { Prisma } from '~~/generated/prisma/client';

export interface MetricRow {
  workId: number;
  chapterId: number | null;
  date: string;
  detailViews: number;
  chapterViews: number;
  completions: number;
  attempts: number;
  completedAttempts: number;
  shareClicks: number;
  quoteClicks: number;
}
export const analyticsBounds = (query: AnalyticsQuery) => ({
  start: beijingDayStart(query.start),
  end: new Date(beijingDayStart(query.end).getTime() + DAY_MS),
});
export const analyticsWorks = (query: AnalyticsQuery, id?: number) =>
  useDB().work.findMany({
    where: { deleted_at: null, content_type: query.type, id },
    select: { id: true, title: true, content_type: true, Cover: { select: { key: true } } },
  });
export const analyticsChapters = (workId: number) =>
  useDB().chapter.findMany({
    where: { work_id: workId, deleted_at: null },
    select: { id: true, title: true, no: true },
    orderBy: [{ priority: 'asc' }, { no: 'asc' }, { id: 'asc' }],
  });

// 分享事件的历史作品/章节 ID 保存在 properties 中，不能只按顶层 work_id 查询。
export const analyticsRows = (query: AnalyticsQuery, workId?: number) => {
  const { start, end } = analyticsBounds(query);
  const chapterDimension = workId ? Prisma.sql`cid` : Prisma.sql`NULL::integer`;
  const attemptChapterDimension = workId ? Prisma.sql`s.cid` : Prisma.sql`NULL::integer`;
  return useDB().$queryRaw<Array<MetricRow>>(Prisma.sql`
 WITH events AS (
  SELECT e.*, COALESCE(e.work_id, CASE WHEN e.properties->>'workId' ~ '^[1-9][0-9]{0,9}$' THEN CASE WHEN (e.properties->>'workId')::bigint <= 2147483647 THEN (e.properties->>'workId')::integer END END) AS wid,
   COALESCE(e.chapter_id, CASE WHEN e.properties->>'chapterId' ~ '^[1-9][0-9]{0,9}$' THEN CASE WHEN (e.properties->>'chapterId')::bigint <= 2147483647 THEN (e.properties->>'chapterId')::integer END END) AS cid
  FROM "AnalyticsEvent" e WHERE e.received_at >= ${start} AND e.received_at < ${end}
   AND e.event_type IN ('work_detail_view', 'chapter_view', 'chapter_complete', 'moelian.work_share_click', 'moelian.novel_quote_share_click')
 ), scoped AS (
  SELECT e.* FROM events e JOIN "Work" w ON w.id = e.wid
  WHERE w.deleted_at IS NULL ${query.type ? Prisma.sql`AND w.content_type = ${query.type}::"ContentType"` : Prisma.empty}
   ${workId ? Prisma.sql`AND w.id = ${workId}` : Prisma.empty}
 ), starts AS (
  SELECT DISTINCT ON (reading_attempt_id, reading_session_id, wid, cid)
   * FROM scoped WHERE event_type = 'chapter_view' AND reading_attempt_id IS NOT NULL AND reading_session_id IS NOT NULL
   ORDER BY reading_attempt_id, reading_session_id, wid, cid, received_at, id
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
   count(*) FILTER (WHERE EXISTS (
    SELECT 1 FROM "AnalyticsEvent" c WHERE c.event_type = 'chapter_complete'
     AND c.reading_attempt_id = s.reading_attempt_id AND c.reading_session_id = s.reading_session_id
     AND c.work_id = s.wid AND c.chapter_id = s.cid AND c.received_at >= s.received_at
   ))
  FROM starts s GROUP BY s.wid, ${attemptChapterDimension}, to_char(s.received_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD')
 )
 SELECT wid::integer AS "workId", cid::integer AS "chapterId", day AS date,
  sum(details)::float8 AS "detailViews", sum(views)::float8 AS "chapterViews", sum(completions)::float8 AS completions,
  sum(shares)::float8 AS "shareClicks", sum(quotes)::float8 AS "quoteClicks",
  sum(attempts)::float8 AS attempts, sum(completed)::float8 AS "completedAttempts"
 FROM rows GROUP BY wid, cid, day
 `);
};
export interface StayRow {
  date: string;
  visitId: string;
  durationMs: number;
}
export const analyticsStay = (query: AnalyticsQuery) => {
  const { start, end } = analyticsBounds(query);
  return useDB().$queryRaw<Array<StayRow>>(Prisma.sql`
 SELECT to_char(received_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD') AS date,
 properties->>'siteVisitId' AS "visitId", sum((properties->>'durationMs')::numeric)::float8 AS "durationMs"
 FROM "AnalyticsEvent" WHERE event_type = 'moelian.site_stay' AND received_at >= ${start} AND received_at < ${end}
 AND jsonb_typeof(properties->'durationMs') = 'number' AND properties->>'durationMs' ~ '^[0-9]+$'
 AND properties->>'siteVisitId' ~ '^[0-9a-fA-F-]{36}$'
 GROUP BY date, properties->>'siteVisitId'
 `);
};

export const cumulativeWorkVisits = async (ids: Array<number>) => {
  if (!ids.length) return new Map<number, { viewCount: number; chapterViewCount: number }>();
  const rows = await useDB().analyticsEvent.groupBy({
    by: ['work_id', 'event_type'],
    where: {
      work_id: { in: ids },
      event_type: { in: ['work_detail_view', 'chapter_view'] },
    },
    _count: { _all: true },
  });
  const result = new Map(ids.map((id) => [id, { viewCount: 0, chapterViewCount: 0 }]));
  for (const row of rows) {
    if (row.work_id === null) continue;
    const count = result.get(row.work_id);
    if (count)
      count[row.event_type === 'chapter_view' ? 'chapterViewCount' : 'viewCount'] = row._count._all;
  }
  return result;
};
export const cumulativeChapterVisits = async (ids: Array<number>) => {
  if (!ids.length) return new Map<number, number>();
  const rows = await useDB().analyticsEvent.groupBy({
    by: ['chapter_id'],
    where: { chapter_id: { in: ids }, event_type: 'chapter_view' },
    _count: { _all: true },
  });
  const result = new Map<number, number>();
  for (const row of rows) {
    if (row.chapter_id !== null) result.set(row.chapter_id, row._count._all);
  }
  return result;
};
