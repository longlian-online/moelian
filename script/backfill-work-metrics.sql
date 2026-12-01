-- cspell:words psql trunc
-- 按北京时间自然日范围回填或重算 WorkHourlyMetric（包含两端，幂等覆盖）。
-- psql -X -v from_date=2026-11-08 -v to_date=2026-12-01 -f script/backfill-work-metrics.sql
\set ON_ERROR_STOP on

SELECT :'from_date'::date <= :'to_date'::date
   AND :'to_date'::date <= (now() AT TIME ZONE 'Asia/Shanghai')::date AS valid_range
\gset
\if :valid_range
\else
  DO $$ BEGIN RAISE EXCEPTION '日期范围须按先后顺序，且不超过当前北京时间日期'; END $$;
\endif

BEGIN;

DELETE FROM "WorkHourlyMetric"
WHERE "stat_hour" >= (:'from_date'::date::timestamp AT TIME ZONE 'Asia/Shanghai')
  AND "stat_hour" < ((:'to_date'::date + 1)::timestamp AT TIME ZONE 'Asia/Shanghai')
  AND "stat_hour" < date_trunc('hour', now());

INSERT INTO "WorkHourlyMetric" (
  "stat_hour", "work_id", "detail_views", "chapter_views", "chapter_completions", "updated_at"
)
SELECT
  date_trunc('hour', "received_at") AS stat_hour,
  "work_id",
  COUNT(*) FILTER (WHERE "event_type" = 'work_detail_view'),
  COUNT(*) FILTER (WHERE "event_type" = 'chapter_view'),
  COUNT(*) FILTER (WHERE "event_type" = 'chapter_complete'),
  NOW()
FROM "AnalyticsEvent"
WHERE "received_at" >= (:'from_date'::date::timestamp AT TIME ZONE 'Asia/Shanghai')
  AND "received_at" < LEAST(
    ((:'to_date'::date + 1)::timestamp AT TIME ZONE 'Asia/Shanghai'),
    date_trunc('hour', now())
  )
  AND "event_type" IN ('work_detail_view', 'chapter_view', 'chapter_complete')
  AND "work_id" IS NOT NULL
GROUP BY 1, 2;

COMMIT;
