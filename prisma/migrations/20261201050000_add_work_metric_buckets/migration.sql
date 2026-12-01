CREATE TYPE "WorkMetricPeriod" AS ENUM ('HOUR', 'DAY');

CREATE TABLE "WorkMetricBucket" (
    "period_type" "WorkMetricPeriod" NOT NULL,
    "period_start" TIMESTAMPTZ(3) NOT NULL,
    "work_id" INTEGER NOT NULL,
    "detail_views" BIGINT NOT NULL,
    "chapter_views" BIGINT NOT NULL,
    "chapter_completions" BIGINT NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WorkMetricBucket_pkey" PRIMARY KEY ("period_type", "period_start", "work_id")
);

CREATE FUNCTION moelian_refresh_work_metrics(
    range_start timestamptz,
    range_end timestamptz,
    rebuild_day boolean
) RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
    day_start timestamptz := date_trunc('day', range_start, 'Asia/Shanghai');
    day_end timestamptz := day_start + interval '24 hours';
    retention_start timestamptz := date_trunc('hour', statement_timestamp() - interval '5 minutes', 'UTC') - interval '72 hours';
    hour_rows integer;
BEGIN
    IF range_start IS NULL OR range_end IS NULL OR rebuild_day IS NULL
       OR range_end <= range_start OR range_end > day_end
       OR range_start <> date_trunc('hour', range_start, 'UTC')
       OR range_end <> date_trunc('hour', range_end, 'UTC')
       OR range_end > date_trunc('hour', statement_timestamp(), 'UTC')
       OR (rebuild_day AND range_start <> day_start)
       OR (NOT rebuild_day AND (range_end <> range_start + interval '1 hour' OR day_start < retention_start)) THEN
        RAISE EXCEPTION 'Invalid work metric refresh range';
    END IF;

    -- Share one transaction lock with scheduled jobs and operator backfills.
    PERFORM pg_advisory_xact_lock(171692883, 1);

    DELETE FROM "WorkMetricBucket"
    WHERE period_type = 'HOUR' AND period_start >= range_start AND period_start < range_end;

    INSERT INTO "WorkMetricBucket" (
        period_type, period_start, work_id, detail_views, chapter_views, chapter_completions, updated_at
    )
    SELECT 'HOUR', date_trunc('hour', received_at, 'UTC'), work_id,
           count(*) FILTER (WHERE event_type = 'work_detail_view'),
           count(*) FILTER (WHERE event_type = 'chapter_view'),
           count(*) FILTER (WHERE event_type = 'chapter_complete'),
           statement_timestamp()
    FROM "AnalyticsEvent"
    WHERE received_at >= range_start AND received_at < range_end
      AND event_type IN ('work_detail_view', 'chapter_view', 'chapter_complete')
      AND work_id IS NOT NULL
    GROUP BY 2, 3;
    GET DIAGNOSTICS hour_rows = ROW_COUNT;

    DELETE FROM "WorkMetricBucket" WHERE period_type = 'DAY' AND period_start = day_start;

    INSERT INTO "WorkMetricBucket" (
        period_type, period_start, work_id, detail_views, chapter_views, chapter_completions, updated_at
    )
    SELECT 'DAY', day_start, work_id, sum(detail_views), sum(chapter_views), sum(chapter_completions),
           statement_timestamp()
    FROM "WorkMetricBucket"
    WHERE period_type = 'HOUR' AND period_start >= day_start AND period_start < day_end
    GROUP BY work_id;

    DELETE FROM "WorkMetricBucket" WHERE period_type = 'HOUR' AND period_start < retention_start;
    RETURN hour_rows;
END;
$$;
