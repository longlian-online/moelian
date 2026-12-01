-- cspell:words trunc
-- 只读对账。检查指定日期的 DAY 和保留期内的 HOUR，零行表示与原始事件一致。
\set ON_ERROR_STOP on

SELECT :'from_date'::date <= :'to_date'::date
   AND :'to_date'::date <= (now() AT TIME ZONE 'Asia/Shanghai')::date AS valid_range
\gset
\if :valid_range
\else
  DO $$ BEGIN RAISE EXCEPTION '日期范围须按先后顺序，且不能包含未来日期'; END $$;
\endif

WITH bounds AS (
  SELECT (:'from_date'::date::timestamp AT TIME ZONE 'Asia/Shanghai') AS range_start,
         ((:'to_date'::date + 1)::timestamp AT TIME ZONE 'Asia/Shanghai') AS range_end,
         date_trunc('hour', now() - interval '5 minutes', 'UTC') AS eligible_end
), raw AS (
  SELECT period.period_type, period.period_start, e.work_id,
         count(*) FILTER (WHERE e.event_type = 'work_detail_view') AS detail_views,
         count(*) FILTER (WHERE e.event_type = 'chapter_view') AS chapter_views,
         count(*) FILTER (WHERE e.event_type = 'chapter_complete') AS chapter_completions
  FROM "AnalyticsEvent" e
  CROSS JOIN bounds b
  CROSS JOIN LATERAL (VALUES
    ('DAY'::"WorkMetricPeriod", date_trunc('day', e.received_at, 'Asia/Shanghai')),
    ('HOUR'::"WorkMetricPeriod", date_trunc('hour', e.received_at, 'UTC'))
  ) AS period(period_type, period_start)
  WHERE e.received_at >= b.range_start AND e.received_at < least(b.range_end, b.eligible_end)
    AND e.event_type IN ('work_detail_view', 'chapter_view', 'chapter_complete')
    AND e.work_id IS NOT NULL
    AND (period.period_type = 'DAY' OR e.received_at >= b.eligible_end - interval '72 hours')
  GROUP BY period.period_type, period.period_start, e.work_id
), buckets AS (
  SELECT period_type, period_start, work_id, detail_views, chapter_views, chapter_completions
  FROM "WorkMetricBucket"
  CROSS JOIN bounds b
  WHERE (period_type = 'DAY' AND period_start >= b.range_start AND period_start < b.range_end)
     OR (period_type = 'HOUR' AND period_start >= greatest(b.range_start, b.eligible_end - interval '72 hours')
         AND period_start < least(b.range_end, b.eligible_end))
)
SELECT period_type, period_start AT TIME ZONE 'Asia/Shanghai' AS period_start_beijing, work_id,
       raw.detail_views AS raw_details, buckets.detail_views AS stored_details,
       raw.chapter_views AS raw_chapters, buckets.chapter_views AS stored_chapters,
       raw.chapter_completions AS raw_completions, buckets.chapter_completions AS stored_completions
FROM raw FULL JOIN buckets USING (period_type, period_start, work_id)
WHERE (raw.detail_views, raw.chapter_views, raw.chapter_completions)
   IS DISTINCT FROM (buckets.detail_views, buckets.chapter_views, buckets.chapter_completions)
ORDER BY period_type, period_start_beijing, work_id;
