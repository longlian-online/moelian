CREATE TYPE "AnalyticsGranularity" AS ENUM ('Hour', 'Day', 'Week');

CREATE TABLE "AnalyticsRollupBucket" (
    "granularity" "AnalyticsGranularity" NOT NULL,
    "bucket_start" TIMESTAMPTZ(0) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnalyticsRollupBucket_pkey" PRIMARY KEY ("granularity", "bucket_start")
);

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

CREATE TABLE "AnalyticsStayMetric" (
    "granularity" "AnalyticsGranularity" NOT NULL,
    "bucket_start" TIMESTAMPTZ(0) NOT NULL,
    "visit_id" UUID NOT NULL,
    "duration_ms" BIGINT NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnalyticsStayMetric_pkey" PRIMARY KEY ("granularity", "bucket_start", "visit_id")
);

CREATE TABLE "AnalyticsKeywordMetric" (
    "granularity" "AnalyticsGranularity" NOT NULL,
    "bucket_start" TIMESTAMPTZ(0) NOT NULL,
    "norm_keyword" TEXT NOT NULL,
    "display_keyword" TEXT NOT NULL,
    "search_count" BIGINT NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AnalyticsKeywordMetric_pkey" PRIMARY KEY ("granularity", "bucket_start", "norm_keyword")
);

-- 回填存量已完成整点小时、自然日与自然周聚合快照（空库零行无开销，保留当前未结束整点小时走实时尾部）。
WITH bounds AS (
    SELECT
        date_trunc('week', MIN("received_at") AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai' AS start_hour,
        date_trunc('hour', CURRENT_TIMESTAMP) AS cutoff_hour
    FROM "AnalyticsEvent"
    WHERE "received_at" < date_trunc('hour', CURRENT_TIMESTAMP)
)
INSERT INTO "AnalyticsRollupBucket" ("granularity", "bucket_start")
SELECT 'Hour'::"AnalyticsGranularity", gs
FROM bounds
CROSS JOIN LATERAL generate_series(bounds.start_hour, bounds.cutoff_hour - INTERVAL '1 hour', INTERVAL '1 hour') AS gs
WHERE bounds.start_hour IS NOT NULL
  AND bounds.start_hour < bounds.cutoff_hour;

WITH bounds AS (
    SELECT
        MIN("bucket_start") AS start_hour,
        MAX("bucket_start") + INTERVAL '1 hour' AS cutoff_hour
    FROM "AnalyticsRollupBucket"
    WHERE "granularity" = 'Hour'
),
events AS (
    SELECT
        e."id",
        e."event_type",
        e."reading_attempt_id",
        e."reading_session_id",
        e."received_at",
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
    WHERE b.start_hour IS NOT NULL
      AND e."received_at" >= b.start_hour
      AND e."received_at" < b.cutoff_hour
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
        "received_at"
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
    CROSS JOIN bounds b
    WHERE b.start_hour IS NOT NULL
      AND c."event_type" = 'chapter_complete'
      AND c."received_at" >= b.start_hour
      AND c."reading_attempt_id" IS NOT NULL
      AND c."reading_session_id" IS NOT NULL
    GROUP BY c."reading_attempt_id", c."reading_session_id", c."work_id", c."chapter_id"
),
hourly_union AS (
    SELECT
        date_trunc('hour', "received_at") AS bucket_start,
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
    GROUP BY 1, 2, 3
    UNION ALL
    SELECT
        date_trunc('hour', s."received_at") AS bucket_start,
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
    GROUP BY 1, 2, 3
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
    'Hour'::"AnalyticsGranularity",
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
FROM hourly_union
GROUP BY bucket_start, work_id, chapter_id;

INSERT INTO "WorkHourlyMetric" (
    "stat_hour",
    "work_id",
    "detail_views",
    "chapter_views",
    "chapter_completions"
)
SELECT
    "bucket_start",
    "work_id",
    SUM("detail_views")::bigint,
    SUM("chapter_views")::bigint,
    SUM("chapter_completions")::bigint
FROM "AnalyticsWorkMetric"
WHERE "granularity" = 'Hour'
GROUP BY "bucket_start", "work_id"
HAVING SUM("detail_views") > 0
    OR SUM("chapter_views") > 0
    OR SUM("chapter_completions") > 0
ON CONFLICT ("stat_hour", "work_id") DO UPDATE SET
    "detail_views" = EXCLUDED."detail_views",
    "chapter_views" = EXCLUDED."chapter_views",
    "chapter_completions" = EXCLUDED."chapter_completions",
    "updated_at" = CURRENT_TIMESTAMP;

WITH bounds AS (
    SELECT
        MIN("bucket_start") AS start_hour,
        MAX("bucket_start") + INTERVAL '1 hour' AS cutoff_hour
    FROM "AnalyticsRollupBucket"
    WHERE "granularity" = 'Hour'
)
INSERT INTO "AnalyticsStayMetric" ("granularity", "bucket_start", "visit_id", "duration_ms")
SELECT
    'Hour'::"AnalyticsGranularity",
    date_trunc('hour', e."received_at") AS bucket_start,
    (e."properties"->>'siteVisitId')::uuid AS visit_id,
    SUM((e."properties"->>'durationMs')::bigint)::bigint AS duration_ms
FROM "AnalyticsEvent" e
CROSS JOIN bounds b
WHERE b.start_hour IS NOT NULL
  AND e."event_type" = 'moelian.site_stay'
  AND e."received_at" >= b.start_hour
  AND e."received_at" < b.cutoff_hour
  AND jsonb_typeof(e."properties"->'durationMs') = 'number'
  AND e."properties"->>'durationMs' ~ '^[0-9]+$'
  AND (e."properties"->>'durationMs')::numeric > 0
  AND e."properties"->>'siteVisitId' ~ '^[0-9a-fA-F-]{36}$'
GROUP BY 1, 2, 3;

WITH bounds AS (
    SELECT
        MIN("bucket_start") AS start_hour,
        MAX("bucket_start") + INTERVAL '1 hour' AS cutoff_hour
    FROM "AnalyticsRollupBucket"
    WHERE "granularity" = 'Hour'
),
raw_kw AS (
    SELECT
        date_trunc('hour', e."received_at") AS bucket_start,
        TRIM(e."properties"->>'keyword') AS kw
    FROM "AnalyticsEvent" e
    CROSS JOIN bounds b
    WHERE b.start_hour IS NOT NULL
      AND e."event_type" = 'moelian.search_submit'
      AND e."received_at" >= b.start_hour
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
    'Hour'::"AnalyticsGranularity",
    bucket_start,
    LOWER(kw),
    MIN(kw),
    COUNT(*)::bigint
FROM raw_kw
GROUP BY bucket_start, LOWER(kw);

WITH bounds AS (
    SELECT
        MIN("bucket_start") AS start_hour,
        MAX("bucket_start") + INTERVAL '1 hour' AS cutoff_hour
    FROM "AnalyticsRollupBucket"
    WHERE "granularity" = 'Hour'
)
INSERT INTO "AnalyticsRollupBucket" ("granularity", "bucket_start")
SELECT 'Day'::"AnalyticsGranularity", gs
FROM bounds
CROSS JOIN LATERAL generate_series(bounds.start_hour, bounds.cutoff_hour - INTERVAL '1 day', INTERVAL '1 day') AS gs
WHERE bounds.start_hour IS NOT NULL
  AND bounds.start_hour + INTERVAL '1 day' <= bounds.cutoff_hour;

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
    'Day'::"AnalyticsGranularity",
    d."bucket_start",
    m."work_id",
    m."chapter_id",
    SUM(m."detail_views")::bigint,
    SUM(m."chapter_views")::bigint,
    SUM(m."chapter_completions")::bigint,
    SUM(m."reading_attempts")::bigint,
    SUM(m."completed_attempts")::bigint,
    SUM(m."share_clicks")::bigint,
    SUM(m."quote_clicks")::bigint
FROM "AnalyticsRollupBucket" d
JOIN "AnalyticsWorkMetric" m
  ON m."granularity" = 'Hour'
 AND m."bucket_start" >= d."bucket_start"
 AND m."bucket_start" < d."bucket_start" + INTERVAL '1 day'
WHERE d."granularity" = 'Day'
GROUP BY d."bucket_start", m."work_id", m."chapter_id";

INSERT INTO "AnalyticsStayMetric" ("granularity", "bucket_start", "visit_id", "duration_ms")
SELECT
    'Day'::"AnalyticsGranularity",
    d."bucket_start",
    m."visit_id",
    SUM(m."duration_ms")::bigint
FROM "AnalyticsRollupBucket" d
JOIN "AnalyticsStayMetric" m
  ON m."granularity" = 'Hour'
 AND m."bucket_start" >= d."bucket_start"
 AND m."bucket_start" < d."bucket_start" + INTERVAL '1 day'
WHERE d."granularity" = 'Day'
GROUP BY d."bucket_start", m."visit_id";

INSERT INTO "AnalyticsKeywordMetric" (
    "granularity",
    "bucket_start",
    "norm_keyword",
    "display_keyword",
    "search_count"
)
SELECT
    'Day'::"AnalyticsGranularity",
    d."bucket_start",
    m."norm_keyword",
    MIN(m."display_keyword"),
    SUM(m."search_count")::bigint
FROM "AnalyticsRollupBucket" d
JOIN "AnalyticsKeywordMetric" m
  ON m."granularity" = 'Hour'
 AND m."bucket_start" >= d."bucket_start"
 AND m."bucket_start" < d."bucket_start" + INTERVAL '1 day'
WHERE d."granularity" = 'Day'
GROUP BY d."bucket_start", m."norm_keyword";

WITH bounds AS (
    SELECT
        MIN("bucket_start") AS start_day,
        MAX("bucket_start") + INTERVAL '1 day' AS cutoff_day
    FROM "AnalyticsRollupBucket"
    WHERE "granularity" = 'Day'
)
INSERT INTO "AnalyticsRollupBucket" ("granularity", "bucket_start")
SELECT 'Week'::"AnalyticsGranularity", gs
FROM bounds
CROSS JOIN LATERAL generate_series(bounds.start_day, bounds.cutoff_day - INTERVAL '7 days', INTERVAL '7 days') AS gs
WHERE bounds.start_day IS NOT NULL
  AND bounds.start_day + INTERVAL '7 days' <= bounds.cutoff_day;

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
    w."bucket_start",
    m."work_id",
    m."chapter_id",
    SUM(m."detail_views")::bigint,
    SUM(m."chapter_views")::bigint,
    SUM(m."chapter_completions")::bigint,
    SUM(m."reading_attempts")::bigint,
    SUM(m."completed_attempts")::bigint,
    SUM(m."share_clicks")::bigint,
    SUM(m."quote_clicks")::bigint
FROM "AnalyticsRollupBucket" w
JOIN "AnalyticsWorkMetric" m
  ON m."granularity" = 'Day'
 AND m."bucket_start" >= w."bucket_start"
 AND m."bucket_start" < w."bucket_start" + INTERVAL '7 days'
WHERE w."granularity" = 'Week'
GROUP BY w."bucket_start", m."work_id", m."chapter_id";

INSERT INTO "AnalyticsStayMetric" ("granularity", "bucket_start", "visit_id", "duration_ms")
SELECT
    'Week'::"AnalyticsGranularity",
    w."bucket_start",
    m."visit_id",
    SUM(m."duration_ms")::bigint
FROM "AnalyticsRollupBucket" w
JOIN "AnalyticsStayMetric" m
  ON m."granularity" = 'Day'
 AND m."bucket_start" >= w."bucket_start"
 AND m."bucket_start" < w."bucket_start" + INTERVAL '7 days'
WHERE w."granularity" = 'Week'
GROUP BY w."bucket_start", m."visit_id";

INSERT INTO "AnalyticsKeywordMetric" (
    "granularity",
    "bucket_start",
    "norm_keyword",
    "display_keyword",
    "search_count"
)
SELECT
    'Week'::"AnalyticsGranularity",
    w."bucket_start",
    m."norm_keyword",
    MIN(m."display_keyword"),
    SUM(m."search_count")::bigint
FROM "AnalyticsRollupBucket" w
JOIN "AnalyticsKeywordMetric" m
  ON m."granularity" = 'Day'
 AND m."bucket_start" >= w."bucket_start"
 AND m."bucket_start" < w."bucket_start" + INTERVAL '7 days'
WHERE w."granularity" = 'Week'
GROUP BY w."bucket_start", m."norm_keyword";
