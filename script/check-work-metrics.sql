-- cspell:words trunc
-- 只读对账。参数与回填脚本一致，零行表示每项计数均一致。
\set ON_ERROR_STOP on
SET TIME ZONE 'Asia/Shanghai';

WITH raw AS (
  SELECT date_trunc('day', received_at) AS period_start, work_id,
         count(*) FILTER (WHERE event_type = 'work_detail_view') AS detail_views,
         count(*) FILTER (WHERE event_type = 'chapter_view') AS chapter_views,
         count(*) FILTER (WHERE event_type = 'chapter_complete') AS chapter_completions
  FROM "AnalyticsEvent"
  WHERE received_at >= :'from_date'::date
    AND received_at < least(:'to_date'::date + interval '1 day', date_trunc('hour', now() - interval '5 minutes'))
    AND event_type IN ('work_detail_view', 'chapter_view', 'chapter_complete')
    AND work_id IS NOT NULL
  GROUP BY 1, 2
), buckets AS (
  SELECT period_start, work_id, detail_views, chapter_views, chapter_completions
  FROM "WorkMetricBucket"
  WHERE period_type = 'DAY' AND period_start >= :'from_date'::date
    AND period_start < :'to_date'::date + interval '1 day'
)
SELECT period_start, work_id,
       raw.detail_views AS raw_details, buckets.detail_views AS stored_details,
       raw.chapter_views AS raw_chapters, buckets.chapter_views AS stored_chapters,
       raw.chapter_completions AS raw_completions, buckets.chapter_completions AS stored_completions
FROM raw FULL JOIN buckets USING (period_start, work_id)
WHERE (raw.detail_views, raw.chapter_views, raw.chapter_completions)
   IS DISTINCT FROM (buckets.detail_views, buckets.chapter_views, buckets.chapter_completions)
ORDER BY period_start, work_id;
