-- 用法：psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -f packages/db/prisma/scripts/v2-postflight-verify.sql（全只读）
-- 适用于完整执行全部 24 组迁移（含 20261227211000_add_recommendation_hourly_metric）后的终态 22 表 / 11 枚举核验。

BEGIN READ ONLY;

SELECT
  '1A_expected_22_tables' AS check_id,
  expected.table_name,
  (t.table_name IS NOT NULL) AS exists_in_public
FROM (
  VALUES
    ('Admin'),
    ('AdminRefreshSession'),
    ('AnalyticsEvent'),
    ('AnalyticsKeywordMetric'),
    ('AnalyticsWorkMetric'),
    ('AppConfig'),
    ('Chapter'),
    ('Feedback'),
    ('MangaResourceMeta'),
    ('ReaderClassificationSubmission'),
    ('ReaderClassificationSubmissionTag'),
    ('RecommendationExclusion'),
    ('RecommendationHourlyMetric'),
    ('Resource'),
    ('Tag'),
    ('User'),
    ('UserReadingHistory'),
    ('UserSession'),
    ('UserShelfItem'),
    ('Work'),
    ('WorkHourlyMetric'),
    ('WorkTag')
) AS expected(table_name)
LEFT JOIN information_schema.tables t
  ON t.table_schema = 'public'
  AND t.table_name = expected.table_name
ORDER BY expected.table_name;

SELECT
  '1B_unexpected_public_tables_should_be_empty' AS check_id,
  t.table_name
FROM information_schema.tables t
WHERE t.table_schema = 'public'
  AND t.table_type = 'BASE TABLE'
  AND t.table_name NOT IN (
    'Admin',
    'AdminRefreshSession',
    'AnalyticsEvent',
    'AnalyticsKeywordMetric',
    'AnalyticsWorkMetric',
    'AppConfig',
    'Chapter',
    'Feedback',
    'MangaResourceMeta',
    'ReaderClassificationSubmission',
    'ReaderClassificationSubmissionTag',
    'RecommendationExclusion',
    'RecommendationHourlyMetric',
    'Resource',
    'Tag',
    'User',
    'UserReadingHistory',
    'UserSession',
    'UserShelfItem',
    'Work',
    'WorkHourlyMetric',
    'WorkTag',
    '_prisma_migrations'
  )
  AND t.table_name NOT LIKE 'AnalyticsEvent\_%' ESCAPE '\'
ORDER BY t.table_name;

SELECT
  '2_retired_tables_should_be_empty' AS check_id,
  t.table_name
FROM information_schema.tables t
WHERE t.table_schema = 'public'
  AND t.table_name IN (
    'RefreshSession',
    'WorkTags',
    'WorkType',
    'DeadMessage',
    'WorkMetricBucket',
    'WorkVisitDaily',
    'WorkVisitReceipt',
    'UploadBatch',
    'UploadBatchChapter',
    'StagingUnit'
  )
ORDER BY t.table_name;

SELECT
  '3A_terminal_enums' AS check_id,
  t.typname AS enum_name,
  ARRAY_AGG(e.enumlabel ORDER BY e.enumsortorder) AS enum_values
FROM pg_type t
JOIN pg_namespace n ON n.oid = t.typnamespace
JOIN pg_enum e ON e.enumtypid = t.oid
WHERE n.nspname = 'public'
  AND t.typtype = 'e'
GROUP BY t.typname
ORDER BY t.typname;

SELECT
  '3B_retired_enums_should_be_empty' AS check_id,
  t.typname AS retired_enum_name
FROM pg_type t
JOIN pg_namespace n ON n.oid = t.typnamespace
WHERE n.nspname = 'public'
  AND t.typname IN ('Role', 'Status', 'UploadBatchStatus', 'StagingUnitStatus')
ORDER BY t.typname;

SELECT
  '4A_partial_unique_indexes' AS check_id,
  i.indexname,
  i.tablename,
  i.indexdef
FROM pg_indexes i
WHERE i.schemaname = 'public'
  AND i.indexname IN (
    'Admin_username_active_key',
    'Work_title_active_key',
    'Chapter_work_id_title_active_key',
    'Tag_name_active_key',
    'User_email_active_key'
  )
ORDER BY i.indexname;

SELECT
  '4B_check_constraints' AS check_id,
  c.conname AS constraint_name,
  c.conrelid::regclass::text AS table_name,
  pg_get_constraintdef(c.oid) AS definition
FROM pg_constraint c
JOIN pg_namespace n ON n.oid = c.connamespace
WHERE n.nspname = 'public'
  AND c.contype = 'c'
  AND c.conname IN (
    'Chapter_published_requires_product_check',
    'Chapter_sort_order_positive_check',
    'Chapter_counts_non_negative_check',
    'MangaResourceMeta_pages_meta_object_check',
    'Resource_size_non_negative_check',
    'User_email_normalized',
    'UserReadingHistory_manga_pages_non_negative_check',
    'UserReadingHistory_novel_position_range_check'
  )
ORDER BY c.conname;

SELECT
  '4C_resource_key_unique_index' AS check_id,
  i.indexname,
  i.tablename,
  i.indexdef
FROM pg_indexes i
WHERE i.schemaname = 'public'
  AND i.indexname = 'Resource_key_key';

SELECT
  '5A_analytics_partition_summary' AS check_id,
  (SELECT COUNT(*)::integer FROM pg_inherits WHERE inhparent = '"AnalyticsEvent"'::regclass) AS partition_count,
  (SELECT COUNT(*)::integer FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'AnalyticsEvent') AS parent_index_count,
  COUNT(*)::bigint AS total_rows
FROM "AnalyticsEvent";

SELECT
  '5B_analytics_partition_list' AS check_id,
  c.relname AS partition_name
FROM pg_inherits i
JOIN pg_class c ON c.oid = i.inhrelid
WHERE i.inhparent = '"AnalyticsEvent"'::regclass
ORDER BY c.relname;

SELECT '6A_terminal_row_counts' AS check_id, 'Admin' AS table_name, COUNT(*)::bigint AS row_count FROM "Admin"
UNION ALL SELECT '6A_terminal_row_counts', 'AdminRefreshSession', COUNT(*)::bigint FROM "AdminRefreshSession"
UNION ALL SELECT '6A_terminal_row_counts', 'AppConfig', COUNT(*)::bigint FROM "AppConfig"
UNION ALL SELECT '6A_terminal_row_counts', 'Work', COUNT(*)::bigint FROM "Work"
UNION ALL SELECT '6A_terminal_row_counts', 'Chapter', COUNT(*)::bigint FROM "Chapter"
UNION ALL SELECT '6A_terminal_row_counts', 'Tag', COUNT(*)::bigint FROM "Tag"
UNION ALL SELECT '6A_terminal_row_counts', 'WorkTag', COUNT(*)::bigint FROM "WorkTag"
UNION ALL SELECT '6A_terminal_row_counts', 'Resource', COUNT(*)::bigint FROM "Resource"
UNION ALL SELECT '6A_terminal_row_counts', 'MangaResourceMeta', COUNT(*)::bigint FROM "MangaResourceMeta"
UNION ALL SELECT '6A_terminal_row_counts', 'AnalyticsEvent', COUNT(*)::bigint FROM "AnalyticsEvent"
UNION ALL SELECT '6A_terminal_row_counts', 'AnalyticsKeywordMetric', COUNT(*)::bigint FROM "AnalyticsKeywordMetric"
UNION ALL SELECT '6A_terminal_row_counts', 'AnalyticsWorkMetric', COUNT(*)::bigint FROM "AnalyticsWorkMetric"
UNION ALL SELECT '6A_terminal_row_counts', 'WorkHourlyMetric', COUNT(*)::bigint FROM "WorkHourlyMetric"
UNION ALL SELECT '6A_terminal_row_counts', 'ReaderClassificationSubmission', COUNT(*)::bigint FROM "ReaderClassificationSubmission"
UNION ALL SELECT '6A_terminal_row_counts', 'ReaderClassificationSubmissionTag', COUNT(*)::bigint FROM "ReaderClassificationSubmissionTag"
UNION ALL SELECT '6A_terminal_row_counts', 'RecommendationExclusion', COUNT(*)::bigint FROM "RecommendationExclusion"
UNION ALL SELECT '6A_terminal_row_counts', 'RecommendationHourlyMetric', COUNT(*)::bigint FROM "RecommendationHourlyMetric"
UNION ALL SELECT '6A_terminal_row_counts', 'Feedback', COUNT(*)::bigint FROM "Feedback"
UNION ALL SELECT '6A_terminal_row_counts', 'User', COUNT(*)::bigint FROM "User"
UNION ALL SELECT '6A_terminal_row_counts', 'UserReadingHistory', COUNT(*)::bigint FROM "UserReadingHistory"
UNION ALL SELECT '6A_terminal_row_counts', 'UserSession', COUNT(*)::bigint FROM "UserSession"
UNION ALL SELECT '6A_terminal_row_counts', 'UserShelfItem', COUNT(*)::bigint FROM "UserShelfItem"
ORDER BY table_name;

-- 未软删 Draft 作品若旗下已有已发布章，合法保留 last_chapter_published_at 非空。
SELECT
  '6B_work_status_breakdown' AS check_id,
  ("deleted_at" IS NOT NULL) AS is_deleted,
  "status",
  COUNT(*)::bigint AS work_count,
  COUNT(*) FILTER (WHERE "published_at" IS NOT NULL)::bigint AS with_published_at,
  COUNT(*) FILTER (WHERE "last_chapter_published_at" IS NOT NULL)::bigint AS with_last_chapter_published_at
FROM "Work"
GROUP BY ("deleted_at" IS NOT NULL), "status"
ORDER BY is_deleted, "status";

SELECT
  '6C_empty_published_works_should_be_zero' AS check_id,
  COUNT(*)::bigint AS violating_work_count
FROM "Work" w
WHERE w."deleted_at" IS NULL
  AND w."status" = 'Published'
  AND NOT EXISTS (
    SELECT 1 FROM "Chapter" c
    WHERE c."work_id" = w."id"
      AND c."deleted_at" IS NULL
      AND c."status" = 'Published'
  );

SELECT
  '6D_tag_kind_breakdown' AS check_id,
  "kind",
  ("deleted_at" IS NOT NULL) AS is_deleted,
  COUNT(*)::bigint AS tag_count
FROM "Tag"
GROUP BY "kind", ("deleted_at" IS NOT NULL)
ORDER BY "kind", is_deleted;

SELECT
  '6E_resource_type_status_breakdown' AS check_id,
  "type",
  "status",
  COUNT(*)::bigint AS resource_count
FROM "Resource"
GROUP BY "type", "status"
ORDER BY "type", "status";

SELECT
  '6G_novel_chapter_word_count_null_check' AS check_id,
  COUNT(*) FILTER (WHERE c."word_count" IS NULL)::bigint AS null_word_count,
  COUNT(*) FILTER (WHERE c."word_count" IS NOT NULL)::bigint AS non_null_word_count
FROM "Chapter" c
JOIN "Work" w ON w."id" = c."work_id"
WHERE w."content_type" = 'Novel';

SELECT
  '6H_active_entity_pending_resources_should_be_zero' AS check_id,
  COUNT(*)::bigint AS violating_resource_count
FROM (
  SELECT "avatar_id" AS resource_id FROM "Admin" WHERE "deleted_at" IS NULL AND "avatar_id" IS NOT NULL
  UNION
  SELECT "cover_id" AS resource_id FROM "Work" WHERE "deleted_at" IS NULL AND "cover_id" IS NOT NULL
  UNION
  SELECT "cover_id" AS resource_id FROM "Tag" WHERE "deleted_at" IS NULL AND "cover_id" IS NOT NULL
  UNION
  SELECT "product_id" AS resource_id FROM "Chapter" WHERE "deleted_at" IS NULL AND "product_id" IS NOT NULL
) active_refs
JOIN "Resource" r ON r."id" = active_refs.resource_id
WHERE r."status" = 'Pending';

EXPLAIN (ANALYZE, BUFFERS)
SELECT "id", "title", "last_chapter_published_at"
FROM "Work"
WHERE "content_type" = 'Manga'
  AND "status" = 'Published'
  AND "deleted_at" IS NULL
ORDER BY "last_chapter_published_at" DESC
LIMIT 20;

EXPLAIN (ANALYZE, BUFFERS)
SELECT "id", "title", "sort_order"
FROM "Chapter"
WHERE "work_id" = (
  SELECT COALESCE(MIN("work_id"), 1)
  FROM "Chapter"
  WHERE "deleted_at" IS NULL AND "status" = 'Published'
)
  AND "deleted_at" IS NULL
  AND "status" = 'Published'
ORDER BY "sort_order" ASC, "id" ASC
LIMIT 50;

EXPLAIN (ANALYZE, BUFFERS)
SELECT "id", "event_type", "work_id", "received_at"
FROM "AnalyticsEvent"
WHERE "received_at" >= '2026-12-01 00:00:00+08:00'
  AND "received_at" < '2027-01-01 00:00:00+08:00'
  AND "event_type" = 'chapter_view'
ORDER BY "received_at" DESC
LIMIT 50;

COMMIT;
