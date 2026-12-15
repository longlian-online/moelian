import {
  DAY_MS,
  formatSiteDate,
  MAX_INT32,
  SITE_TIME_ZONE,
  siteDayStart,
} from '@moelian/contracts/common';
import {
  CUSTOM_ANALYTICS_EVENT_CODES,
  SHARE_ANALYTICS_EVENT_CODES,
  WORK_ANALYTICS_EVENT_TYPE_LIST,
  WORK_ANALYTICS_EVENT_TYPES,
} from '@moelian/contracts/public';
import { Prisma } from '@moelian/db';

export const HOUR_MS = 60 * 60 * 1000;
export const WEEK_MS = 7 * DAY_MS;

const WORK_METRIC_EVENT_TYPES: ReadonlyArray<string> = [
  ...WORK_ANALYTICS_EVENT_TYPE_LIST,
  ...SHARE_ANALYTICS_EVENT_CODES,
];

export const floorToUtcHour = (date: Date): Date =>
  new Date(Math.floor(date.getTime() / HOUR_MS) * HOUR_MS);

export const resolvePreviousStatHour = (runAt: Date): Date =>
  new Date(floorToUtcHour(runAt).getTime() - HOUR_MS);

export const siteDayStartOf = (date: Date): Date => siteDayStart(formatSiteDate(date));

export const resolvePreviousStatDay = (runAt: Date): Date =>
  new Date(siteDayStartOf(runAt).getTime() - DAY_MS);

export const siteWeekStartOf = (date: Date): Date => {
  const siteDate = formatSiteDate(date);
  const dayStart = siteDayStart(siteDate);
  const dayOfWeek = new Date(`${siteDate}T00:00:00.000Z`).getUTCDay();
  const daysSinceMonday = (dayOfWeek + 6) % 7;
  return new Date(dayStart.getTime() - daysSinceMonday * DAY_MS);
};

export const resolvePreviousStatWeek = (runAt: Date): Date =>
  new Date(siteWeekStartOf(runAt).getTime() - WEEK_MS);

const buildBucketTimeExpr = (column: Prisma.Sql, granularity: 'Hour' | 'Day'): Prisma.Sql =>
  granularity === 'Hour'
    ? Prisma.sql`date_trunc('hour', ${column})`
    : Prisma.sql`(date_trunc('day', ${column} AT TIME ZONE ${SITE_TIME_ZONE}) AT TIME ZONE ${SITE_TIME_ZONE})`;

// 分享事件兼容 properties 历史 ID；完读判定经 reading_attempt_id 索引点查以避免全表扫描 completions。
export const buildRawWorkMetricRowsSql = (
  start: Date,
  end: Date,
  granularity: 'Hour' | 'Day',
): Prisma.Sql => {
  const allMetricEvents = [...WORK_METRIC_EVENT_TYPES];
  const widExpr = Prisma.sql`COALESCE(e.work_id, CASE WHEN e.properties->>'workId' ~ '^[1-9][0-9]{0,9}$' THEN CASE WHEN (e.properties->>'workId')::bigint <= ${MAX_INT32} THEN (e.properties->>'workId')::integer END END)`;
  const cidExpr = Prisma.sql`COALESCE(e.chapter_id, CASE WHEN e.properties->>'chapterId' ~ '^[1-9][0-9]{0,9}$' THEN CASE WHEN (e.properties->>'chapterId')::bigint <= ${MAX_INT32} THEN (e.properties->>'chapterId')::integer END END, 0)`;
  const veBucketExpr = buildBucketTimeExpr(Prisma.sql`ve.received_at`, granularity);
  const startBucketExpr = buildBucketTimeExpr(Prisma.sql`s.received_at`, granularity);

  return Prisma.sql`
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
        WHERE e.received_at >= ${start}
          AND e.received_at < ${end}
          AND e.event_type = ANY(${allMetricEvents}::text[])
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
              AND prev.received_at < ${start}
          )
        ORDER BY ve.reading_attempt_id, ve.reading_session_id, ve.wid, ve.cid, ve.received_at, ve.id
      )
      SELECT
        ${veBucketExpr} AS bucket_time,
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
        ${startBucketExpr} AS bucket_time,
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
            AND c.received_at >= ${start}
        ))::bigint AS completed_attempts,
        0::bigint,
        0::bigint
      FROM starts s
      GROUP BY 1, 2, 3
    ) u
    GROUP BY u.bucket_time, u.wid, u.cid
  `;
};

export const buildRawKeywordRowsSql = (
  start: Date,
  end: Date,
  granularity: 'Hour' | 'Day',
): Prisma.Sql => {
  const bucketExpr = buildBucketTimeExpr(Prisma.sql`e.received_at`, granularity);
  return Prisma.sql`
    SELECT
      raw_kw.bucket_time,
      LOWER(raw_kw.kw) AS norm_keyword,
      MIN(raw_kw.kw) AS display_keyword,
      COUNT(*)::bigint AS search_count
    FROM (
      SELECT
        ${bucketExpr} AS bucket_time,
        TRIM(e.properties->>'keyword') AS kw
      FROM "AnalyticsEvent" e
      WHERE e.event_type = ${CUSTOM_ANALYTICS_EVENT_CODES.searchSubmit}
        AND e.received_at >= ${start}
        AND e.received_at < ${end}
        AND NULLIF(TRIM(e.properties->>'keyword'), '') IS NOT NULL
    ) raw_kw
    GROUP BY raw_kw.bucket_time, LOWER(raw_kw.kw)
  `;
};
