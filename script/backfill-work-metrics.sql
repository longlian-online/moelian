-- cspell:words psql
-- 按北京时间自然日范围回填或重算 WorkDailyMetric（包含两端，幂等覆盖）。
-- psql -X -v from_date=2026-11-08 -v to_date=2026-11-30 -f script/backfill-work-metrics.sql
\set ON_ERROR_STOP on

SELECT :'from_date'::date <= :'to_date'::date
   AND :'to_date'::date < (now() AT TIME ZONE 'Asia/Shanghai')::date AS valid_range
\gset
\if :valid_range
\else
  DO $$ BEGIN RAISE EXCEPTION '日期范围须按先后顺序，且仅允许回填已结束的历史自然日'; END $$;
\endif

BEGIN;

DELETE FROM "WorkDailyMetric"
WHERE "stat_date" >= :'from_date'::date
  AND "stat_date" <= :'to_date'::date;

INSERT INTO "WorkDailyMetric" (
  "stat_date", "work_id", "detail_views", "chapter_views", "chapter_completions", "updated_at"
)
SELECT
  ("received_at" AT TIME ZONE 'Asia/Shanghai')::date AS stat_date,
  "work_id",
  COUNT(*) FILTER (WHERE "event_type" = 'work_detail_view'),
  COUNT(*) FILTER (WHERE "event_type" = 'chapter_view'),
  COUNT(*) FILTER (WHERE "event_type" = 'chapter_complete'),
  NOW()
FROM "AnalyticsEvent"
WHERE "received_at" >= (:'from_date'::date::timestamp AT TIME ZONE 'Asia/Shanghai')
  AND "received_at" < ((:'to_date'::date + 1)::timestamp AT TIME ZONE 'Asia/Shanghai')
  AND "event_type" IN ('work_detail_view', 'chapter_view', 'chapter_complete')
  AND "work_id" IS NOT NULL
GROUP BY 1, 2;

COMMIT;
