import { DAY_MS, formatSiteDate, MAX_INT32, siteDayStart } from '@moelian/contracts/common';
import {
  CUSTOM_ANALYTICS_EVENT_CODES,
  SHARE_ANALYTICS_EVENT_CODES,
  WORK_ANALYTICS_EVENT_TYPE_LIST,
  WORK_ANALYTICS_EVENT_TYPES,
} from '@moelian/contracts/public';
import { AnalyticsGranularity, Prisma } from '@moelian/db';

export const HOUR_MS = 60 * 60 * 1000;
export const WEEK_MS = 7 * DAY_MS;

const WORK_METRIC_EVENT_TYPES: ReadonlyArray<string> = [
  ...WORK_ANALYTICS_EVENT_TYPE_LIST,
  ...SHARE_ANALYTICS_EVENT_CODES,
];

export interface RollupBucketRow {
  granularity: AnalyticsGranularity;
  bucket_start: Date;
}

export type CoveredBuckets = Record<AnalyticsGranularity, Set<number>>;

interface RollupBucketSelection {
  granularityList: Array<AnalyticsGranularity>;
  bucketStarts: Array<Date>;
}

export interface RawTimeSlice {
  start?: Date;
  end?: Date;
}

export interface RollupQueryPlan {
  buckets: RollupBucketSelection;
  rawSlices: Array<RawTimeSlice>;
}

const floorToUtcHour = (date: Date): Date =>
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

const bucketDurationMs = (granularity: AnalyticsGranularity): number => {
  if (granularity === AnalyticsGranularity.Week) return WEEK_MS;
  if (granularity === AnalyticsGranularity.Day) return DAY_MS;
  return HOUR_MS;
};

export const buildCoveredBuckets = (rows: Array<RollupBucketRow>): CoveredBuckets => {
  const covered: CoveredBuckets = {
    [AnalyticsGranularity.Hour]: new Set(),
    [AnalyticsGranularity.Day]: new Set(),
    [AnalyticsGranularity.Week]: new Set(),
  };
  for (const row of rows) {
    covered[row.granularity].add(row.bucket_start.getTime());
  }
  return covered;
};

/** 按最粗可用粒度（Week → Day → Hour）贪心切分窗口，未命中部分合并为最少连续原始区间。 */
export const planRollupWindow = (
  rangeStartMs: number,
  rangeEndMs: number,
  covered: CoveredBuckets,
  maxGranularity: 'Day' | 'Week',
): RollupQueryPlan => {
  const granularityList: Array<AnalyticsGranularity> = [];
  const bucketStarts: Array<Date> = [];
  const rawSlices: Array<RawTimeSlice> = [];

  const weekSet = covered[AnalyticsGranularity.Week];
  const daySet = covered[AnalyticsGranularity.Day];
  const hourSet = covered[AnalyticsGranularity.Hour];

  let cursor = rangeStartMs;
  while (cursor < rangeEndMs) {
    if (
      maxGranularity === AnalyticsGranularity.Week &&
      cursor + WEEK_MS <= rangeEndMs &&
      weekSet.has(cursor)
    ) {
      granularityList.push(AnalyticsGranularity.Week);
      bucketStarts.push(new Date(cursor));
      cursor += WEEK_MS;
      continue;
    }
    if (cursor + DAY_MS <= rangeEndMs && daySet.has(cursor)) {
      granularityList.push(AnalyticsGranularity.Day);
      bucketStarts.push(new Date(cursor));
      cursor += DAY_MS;
      continue;
    }
    if (cursor + HOUR_MS <= rangeEndMs && hourSet.has(cursor)) {
      granularityList.push(AnalyticsGranularity.Hour);
      bucketStarts.push(new Date(cursor));
      cursor += HOUR_MS;
      continue;
    }

    const nextStep = Math.min(cursor + HOUR_MS, rangeEndMs);
    const prevRaw = rawSlices.at(-1);
    if (prevRaw?.end?.getTime() === cursor) {
      prevRaw.end = new Date(nextStep);
    } else {
      rawSlices.push({ start: new Date(cursor), end: new Date(nextStep) });
    }
    cursor = nextStep;
  }

  return {
    buckets: { granularityList, bucketStarts },
    rawSlices,
  };
};

/** 规划全量累计时间轴：已聚合跨度内部走 Week/Day/Hour，首尾未覆盖边界保留开放区间以触发分区裁剪。 */
export const planAllTimeRollup = (covered: CoveredBuckets): RollupQueryPlan => {
  let minStartMs = Number.POSITIVE_INFINITY;
  let maxEndMs = Number.NEGATIVE_INFINITY;

  for (const granularity of [
    AnalyticsGranularity.Week,
    AnalyticsGranularity.Day,
    AnalyticsGranularity.Hour,
  ]) {
    const duration = bucketDurationMs(granularity);
    for (const startMs of covered[granularity]) {
      if (startMs < minStartMs) minStartMs = startMs;
      if (startMs + duration > maxEndMs) maxEndMs = startMs + duration;
    }
  }

  if (!Number.isFinite(minStartMs) || !Number.isFinite(maxEndMs)) {
    return {
      buckets: { granularityList: [], bucketStarts: [] },
      rawSlices: [{}],
    };
  }

  const inner = planRollupWindow(minStartMs, maxEndMs, covered, AnalyticsGranularity.Week);
  const rawSlices: Array<RawTimeSlice> = [];

  const firstInner = inner.rawSlices[0];
  if (firstInner?.start?.getTime() === minStartMs) {
    rawSlices.push({ end: firstInner.end }, ...inner.rawSlices.slice(1));
  } else {
    rawSlices.push({ end: new Date(minStartMs) }, ...inner.rawSlices);
  }

  const lastRaw = rawSlices.at(-1);
  if (lastRaw?.end?.getTime() === maxEndMs) {
    if (lastRaw.start === undefined) {
      return { buckets: inner.buckets, rawSlices: [{}] };
    }
    lastRaw.end = undefined;
  } else {
    rawSlices.push({ start: new Date(maxEndMs) });
  }

  return { buckets: inner.buckets, rawSlices };
};

export const buildSliceTimeWhere = (column: Prisma.Sql, slice: RawTimeSlice): Prisma.Sql => {
  if (slice.start && slice.end) {
    return Prisma.sql`${column} >= ${slice.start} AND ${column} < ${slice.end}`;
  }
  if (slice.start) {
    return Prisma.sql`${column} >= ${slice.start}`;
  }
  if (slice.end) {
    return Prisma.sql`${column} < ${slice.end}`;
  }
  return Prisma.sql`TRUE`;
};

// 分享事件兼容 properties 历史 ID；完读判定经 reading_attempt_id 索引点查以避免全表扫描 completions。
export const buildRawWorkMetricRowsSql = (
  slice: RawTimeSlice,
  options?: { workId?: number },
): Prisma.Sql => {
  const workId = options?.workId;
  const timeFilter = buildSliceTimeWhere(Prisma.sql`e.received_at`, slice);
  const cidExpr = Prisma.sql`COALESCE(e.chapter_id, CASE WHEN e.properties->>'chapterId' ~ '^[1-9][0-9]{0,9}$' THEN CASE WHEN (e.properties->>'chapterId')::bigint <= ${MAX_INT32} THEN (e.properties->>'chapterId')::integer END END, 0)`;
  const allMetricEvents = [...WORK_METRIC_EVENT_TYPES];
  const shareEvents = [...SHARE_ANALYTICS_EVENT_CODES];

  const rawEventsSql = workId
    ? Prisma.sql`
      SELECT e.id, e.event_type, e.reading_attempt_id, e.reading_session_id, e.received_at,
        e.work_id AS wid, ${cidExpr} AS cid
      FROM "AnalyticsEvent" e
      WHERE e.work_id = ${workId}
        AND ${timeFilter}
        AND e.event_type = ANY(${allMetricEvents}::text[])
      UNION ALL
      SELECT e.id, e.event_type, e.reading_attempt_id, e.reading_session_id, e.received_at,
        CAST(${workId} AS integer) AS wid, ${cidExpr} AS cid
      FROM "AnalyticsEvent" e
      WHERE e.work_id IS NULL
        AND ${timeFilter}
        AND e.event_type = ANY(${shareEvents}::text[])
        AND e.properties->>'workId' = ${String(workId)}`
    : Prisma.sql`
      SELECT e.id, e.event_type, e.reading_attempt_id, e.reading_session_id, e.received_at,
        COALESCE(e.work_id, CASE WHEN e.properties->>'workId' ~ '^[1-9][0-9]{0,9}$' THEN CASE WHEN (e.properties->>'workId')::bigint <= ${MAX_INT32} THEN (e.properties->>'workId')::integer END END) AS wid,
        ${cidExpr} AS cid
      FROM "AnalyticsEvent" e
      WHERE ${timeFilter}
        AND e.event_type = ANY(${allMetricEvents}::text[])`;

  const notStartedEarlierSql = slice.start
    ? Prisma.sql`AND NOT EXISTS (
        SELECT 1 FROM "AnalyticsEvent" prev
        WHERE prev.reading_attempt_id = ve.reading_attempt_id
          AND prev.reading_session_id = ve.reading_session_id
          AND prev.work_id = ve.wid
          AND prev.chapter_id = ve.cid
          AND prev.event_type = ${WORK_ANALYTICS_EVENT_TYPES.chapter}
          AND prev.received_at < ${slice.start}
      )`
    : Prisma.empty;

  const completionLowerBoundSql = slice.start
    ? Prisma.sql`AND c.received_at >= ${slice.start}`
    : Prisma.empty;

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
      WITH raw_events AS (${rawEventsSql}),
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
          ${notStartedEarlierSql}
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
            ${completionLowerBoundSql}
        ))::bigint AS completed_attempts,
        0::bigint,
        0::bigint
      FROM starts s
      GROUP BY 1, 2, 3
    ) u
    GROUP BY u.bucket_time, u.wid, u.cid
  `;
};

export const buildRawStayRowsSql = (slice: RawTimeSlice): Prisma.Sql => Prisma.sql`
  SELECT
    date_trunc('hour', e.received_at) AS bucket_time,
    (e.properties->>'siteVisitId')::uuid AS visit_id,
    SUM((e.properties->>'durationMs')::bigint)::bigint AS duration_ms
  FROM "AnalyticsEvent" e
  WHERE e.event_type = ${CUSTOM_ANALYTICS_EVENT_CODES.siteStay}
    AND ${buildSliceTimeWhere(Prisma.sql`e.received_at`, slice)}
    AND jsonb_typeof(e.properties->'durationMs') = 'number'
    AND e.properties->>'durationMs' ~ '^[0-9]+$'
    AND (e.properties->>'durationMs')::numeric > 0
    AND e.properties->>'siteVisitId' ~ '^[0-9a-fA-F-]{36}$'
  GROUP BY 1, 2
`;

export const buildRawKeywordRowsSql = (slice: RawTimeSlice): Prisma.Sql => Prisma.sql`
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
      AND ${buildSliceTimeWhere(Prisma.sql`e.received_at`, slice)}
      AND NULLIF(TRIM(e.properties->>'keyword'), '') IS NOT NULL
  ) raw_kw
  GROUP BY raw_kw.bucket_time, LOWER(raw_kw.kw)
`;
