-- cspell:words psql trunc
-- 在已设置 PG 连接参数的维护机执行。from_date 和 to_date 都是北京时间日期，包含两端。
-- psql -X -v from_date=2026-11-01 -v to_date=2026-11-30 -f script/backfill-work-metrics.sql
\set ON_ERROR_STOP on
SET TIME ZONE 'Asia/Shanghai';

SELECT :'from_date'::date <= :'to_date'::date AND :'to_date'::date <= CURRENT_DATE AS valid_range
\gset
\if :valid_range
\else
  DO $$ BEGIN RAISE EXCEPTION '日期范围须按先后顺序，且不能包含未来日期'; END $$;
\endif

-- 每个 SELECT 单独提交。今天的截止时刻在执行该日时确定。
SELECT format(
  'SELECT moelian_refresh_work_metrics(%L::timestamptz, least(%L::timestamptz, date_trunc(''hour'', statement_timestamp() - interval ''5 minutes'')), true) WHERE %L::timestamptz < date_trunc(''hour'', statement_timestamp() - interval ''5 minutes'')',
  day_start, day_start + interval '1 day', day_start
)
FROM generate_series(:'from_date'::date::timestamptz, :'to_date'::date::timestamptz, interval '1 day') AS days(day_start)
ORDER BY day_start
\gexec
