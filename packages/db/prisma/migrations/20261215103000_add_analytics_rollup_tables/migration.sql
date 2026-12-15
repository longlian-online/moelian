CREATE TYPE "AnalyticsGranularity" AS ENUM ('Hour', 'Day', 'Week');

CREATE TABLE "AnalyticsWorkMetric" (
    "granularity" "AnalyticsGranularity" NOT NULL,
    "bucket_start" TIMESTAMPTZ(0) NOT NULL,
    "work_id" INTEGER NOT NULL,
    "chapter_id" INTEGER NOT NULL,
    "detail_views" BIGINT NOT NULL,
    "chapter_views" BIGINT NOT NULL,
    "chapter_completions" BIGINT NOT NULL,
    "reading_attempts" BIGINT NOT NULL,
    "completed_attempts" BIGINT NOT NULL,
    "share_clicks" BIGINT NOT NULL,
    "quote_clicks" BIGINT NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnalyticsWorkMetric_pkey" PRIMARY KEY ("granularity", "bucket_start", "work_id", "chapter_id")
);

CREATE INDEX "AnalyticsWorkMetric_granularity_work_id_bucket_start_idx"
    ON "AnalyticsWorkMetric"("granularity", "work_id", "bucket_start");

CREATE INDEX "AnalyticsWorkMetric_granularity_chapter_id_bucket_start_idx"
    ON "AnalyticsWorkMetric"("granularity", "chapter_id", "bucket_start");

CREATE TABLE "AnalyticsKeywordMetric" (
    "granularity" "AnalyticsGranularity" NOT NULL,
    "bucket_start" TIMESTAMPTZ(0) NOT NULL,
    "norm_keyword" TEXT NOT NULL,
    "display_keyword" TEXT NOT NULL,
    "search_count" BIGINT NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnalyticsKeywordMetric_pkey" PRIMARY KEY ("granularity", "bucket_start", "norm_keyword")
);

-- 回填存量：过去完整北京自然日直接落 Day、完整自然周上卷落 Week；Hour 仅保留当日已完成整点小时。
WITH bounds AS (
    SELECT
        date_trunc('hour', CURRENT_TIMESTAMP) AS cutoff_hour,
        date_trunc('day', date_trunc('hour', CURRENT_TIMESTAMP) AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai' AS today_start,
        date_trunc('week', date_trunc('hour', CURRENT_TIMESTAMP) AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai' AS current_week_start
),
events AS (
    SELECT
        e."id",
        e."event_type",
        e."reading_attempt_id",
        e."reading_session_id",
        e."received_at",
        CASE
            WHEN e."received_at" < b.today_start THEN 'Day'::"AnalyticsGranularity"
            ELSE 'Hour'::"AnalyticsGranularity"
        END AS granularity,
        CASE
            WHEN e."received_at" < b.today_start THEN
                date_trunc('day', e."received_at" AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai'
            ELSE
                date_trunc('hour', e."received_at")
        END AS bucket_start,
        COALESCE(
            e."work_id",
            CASE
                WHEN e."properties"->>'workId' ~ '^[1-9][0-9]{0,9}$'
                 AND (e."properties"->>'workId')::bigint <= 2147483647
                THEN (e."properties"->>'workId')::integer
            END
        ) AS wid,
        COALESCE(
            e."chapter_id",
            CASE
                WHEN e."properties"->>'chapterId' ~ '^[1-9][0-9]{0,9}$'
                 AND (e."properties"->>'chapterId')::bigint <= 2147483647
                THEN (e."properties"->>'chapterId')::integer
            END,
            0
        ) AS cid
    FROM "AnalyticsEvent" e
    CROSS JOIN bounds b
    WHERE e."received_at" < b.cutoff_hour
      AND e."event_type" IN (
          'work_detail_view',
          'chapter_view',
          'chapter_complete',
          'moelian.work_share_click',
          'moelian.novel_quote_share_click'
      )
),
valid_events AS (
    SELECT * FROM events WHERE wid IS NOT NULL
),
starts AS (
    SELECT DISTINCT ON ("reading_attempt_id", "reading_session_id", wid, cid)
        "reading_attempt_id",
        "reading_session_id",
        wid,
        cid,
        "received_at",
        granularity,
        bucket_start
    FROM valid_events
    WHERE "event_type" = 'chapter_view'
      AND "reading_attempt_id" IS NOT NULL
      AND "reading_session_id" IS NOT NULL
      AND cid > 0
    ORDER BY "reading_attempt_id", "reading_session_id", wid, cid, "received_at", "id"
),
completions AS (
    SELECT
        c."reading_attempt_id",
        c."reading_session_id",
        c."work_id",
        c."chapter_id",
        MAX(c."received_at") AS max_completed_at
    FROM "AnalyticsEvent" c
    WHERE c."event_type" = 'chapter_complete'
      AND c."reading_attempt_id" IS NOT NULL
      AND c."reading_session_id" IS NOT NULL
    GROUP BY c."reading_attempt_id", c."reading_session_id", c."work_id", c."chapter_id"
),
work_union AS (
    SELECT
        granularity,
        bucket_start,
        wid AS work_id,
        cid AS chapter_id,
        COUNT(*) FILTER (WHERE "event_type" = 'work_detail_view')::bigint AS detail_views,
        COUNT(*) FILTER (WHERE "event_type" = 'chapter_view')::bigint AS chapter_views,
        COUNT(*) FILTER (WHERE "event_type" = 'chapter_complete')::bigint AS chapter_completions,
        0::bigint AS reading_attempts,
        0::bigint AS completed_attempts,
        COUNT(*) FILTER (WHERE "event_type" = 'moelian.work_share_click')::bigint AS share_clicks,
        COUNT(*) FILTER (WHERE "event_type" = 'moelian.novel_quote_share_click')::bigint AS quote_clicks
    FROM valid_events
    GROUP BY 1, 2, 3, 4
    UNION ALL
    SELECT
        s.granularity,
        s.bucket_start,
        s.wid AS work_id,
        s.cid AS chapter_id,
        0::bigint,
        0::bigint,
        0::bigint,
        COUNT(*)::bigint AS reading_attempts,
        COUNT(*) FILTER (WHERE c.max_completed_at >= s."received_at")::bigint AS completed_attempts,
        0::bigint,
        0::bigint
    FROM starts s
    LEFT JOIN completions c
      ON c."reading_attempt_id" = s."reading_attempt_id"
     AND c."reading_session_id" = s."reading_session_id"
     AND c."work_id" = s.wid
     AND c."chapter_id" = s.cid
    GROUP BY 1, 2, 3, 4
)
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
    "quote_clicks"
)
SELECT
    granularity,
    bucket_start,
    work_id,
    chapter_id,
    SUM(detail_views)::bigint,
    SUM(chapter_views)::bigint,
    SUM(chapter_completions)::bigint,
    SUM(reading_attempts)::bigint,
    SUM(completed_attempts)::bigint,
    SUM(share_clicks)::bigint,
    SUM(quote_clicks)::bigint
FROM work_union
GROUP BY granularity, bucket_start, work_id, chapter_id;

INSERT INTO "WorkHourlyMetric" (
    "stat_hour",
    "work_id",
    "detail_views",
    "chapter_views",
    "chapter_completions"
)
SELECT
    date_trunc('hour', e."received_at") AS stat_hour,
    e."work_id"::integer AS work_id,
    COUNT(*) FILTER (WHERE e."event_type" = 'work_detail_view')::bigint AS detail_views,
    COUNT(*) FILTER (WHERE e."event_type" = 'chapter_view')::bigint AS chapter_views,
    COUNT(*) FILTER (WHERE e."event_type" = 'chapter_complete')::bigint AS chapter_completions
FROM "AnalyticsEvent" e
WHERE e."received_at" >= date_trunc('hour', CURRENT_TIMESTAMP) - INTERVAL '48 hours'
  AND e."received_at" < date_trunc('hour', CURRENT_TIMESTAMP)
  AND e."work_id" IS NOT NULL
  AND e."event_type" IN ('work_detail_view', 'chapter_view', 'chapter_complete')
GROUP BY 1, 2
ON CONFLICT ("stat_hour", "work_id") DO UPDATE SET
    "detail_views" = EXCLUDED."detail_views",
    "chapter_views" = EXCLUDED."chapter_views",
    "chapter_completions" = EXCLUDED."chapter_completions",
    "updated_at" = CURRENT_TIMESTAMP;

WITH bounds AS (
    SELECT
        date_trunc('hour', CURRENT_TIMESTAMP) AS cutoff_hour,
        date_trunc('day', date_trunc('hour', CURRENT_TIMESTAMP) AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai' AS today_start
),
raw_kw AS (
    SELECT
        CASE
            WHEN e."received_at" < b.today_start THEN 'Day'::"AnalyticsGranularity"
            ELSE 'Hour'::"AnalyticsGranularity"
        END AS granularity,
        CASE
            WHEN e."received_at" < b.today_start THEN
                date_trunc('day', e."received_at" AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai'
            ELSE
                date_trunc('hour', e."received_at")
        END AS bucket_start,
        TRIM(e."properties"->>'keyword') AS kw
    FROM "AnalyticsEvent" e
    CROSS JOIN bounds b
    WHERE e."event_type" = 'moelian.search_submit'
      AND e."received_at" < b.cutoff_hour
      AND NULLIF(TRIM(e."properties"->>'keyword'), '') IS NOT NULL
)
INSERT INTO "AnalyticsKeywordMetric" (
    "granularity",
    "bucket_start",
    "norm_keyword",
    "display_keyword",
    "search_count"
)
SELECT
    granularity,
    bucket_start,
    LOWER(kw),
    MIN(kw),
    COUNT(*)::bigint
FROM raw_kw
GROUP BY granularity, bucket_start, LOWER(kw);

WITH bounds AS (
    SELECT
        date_trunc('week', date_trunc('hour', CURRENT_TIMESTAMP) AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai' AS current_week_start
)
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
    "quote_clicks"
)
SELECT
    'Week'::"AnalyticsGranularity",
    date_trunc('week', m."bucket_start" AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai' AS week_start,
    m."work_id",
    m."chapter_id",
    SUM(m."detail_views")::bigint,
    SUM(m."chapter_views")::bigint,
    SUM(m."chapter_completions")::bigint,
    SUM(m."reading_attempts")::bigint,
    SUM(m."completed_attempts")::bigint,
    SUM(m."share_clicks")::bigint,
    SUM(m."quote_clicks")::bigint
FROM "AnalyticsWorkMetric" m
CROSS JOIN bounds b
WHERE m."granularity" = 'Day'
  AND m."bucket_start" < b.current_week_start
GROUP BY 2, 3, 4;

WITH bounds AS (
    SELECT
        date_trunc('week', date_trunc('hour', CURRENT_TIMESTAMP) AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai' AS current_week_start
)
INSERT INTO "AnalyticsKeywordMetric" (
    "granularity",
    "bucket_start",
    "norm_keyword",
    "display_keyword",
    "search_count"
)
SELECT
    'Week'::"AnalyticsGranularity",
    date_trunc('week', m."bucket_start" AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai' AS week_start,
    m."norm_keyword",
    MIN(m."display_keyword"),
    SUM(m."search_count")::bigint
FROM "AnalyticsKeywordMetric" m
CROSS JOIN bounds b
WHERE m."granularity" = 'Day'
  AND m."bucket_start" < b.current_week_start
GROUP BY 2, 3;
