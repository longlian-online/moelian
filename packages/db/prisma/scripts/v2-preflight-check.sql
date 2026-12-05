-- 用法：psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -f packages/db/prisma/scripts/v2-preflight-check.sql（全只读）
-- 切流前清零：A类上架单 content_id 转 ExtractNovel（word_count 留 NULL）、A类残章软删、B类清 content_id 交 GC，并核查 _prisma_migrations 失败与 PR #53 分叉记录。

BEGIN READ ONLY;

SELECT
  '1A_content_only_summary' AS check_id,
  c."status",
  c."content_type",
  COUNT(*)::bigint AS chapter_count
FROM "Chapter" c
WHERE c."deleted_at" IS NULL
  AND c."content_id" IS NOT NULL
  AND c."product_id" IS NULL
GROUP BY c."status", c."content_type"
ORDER BY c."status", c."content_type";

SELECT
  '1A_content_only_detail' AS check_id,
  c."id" AS chapter_id,
  c."work_id",
  w."title" AS work_title,
  c."title" AS chapter_title,
  c."content_type",
  c."status" AS chapter_status,
  c."content_id",
  r."type" AS resource_type,
  r."key" AS resource_key,
  r."size" AS resource_size
FROM "Chapter" c
JOIN "Work" w ON w."id" = c."work_id"
LEFT JOIN "Resource" r ON r."id" = c."content_id"
WHERE c."deleted_at" IS NULL
  AND c."content_id" IS NOT NULL
  AND c."product_id" IS NULL
ORDER BY c."status" DESC, c."work_id", c."id";

SELECT
  '1B_dual_product_summary' AS check_id,
  COUNT(*)::bigint AS chapter_count,
  COALESCE(SUM(rc."size"::bigint), 0)::bigint AS reclaimable_bytes
FROM "Chapter" c
LEFT JOIN "Resource" rc ON rc."id" = c."content_id"
WHERE c."content_id" IS NOT NULL
  AND c."product_id" IS NOT NULL;

SELECT
  '1B_dual_product_detail' AS check_id,
  c."id" AS chapter_id,
  c."work_id",
  c."title" AS chapter_title,
  c."status" AS chapter_status,
  c."deleted_at" AS chapter_deleted_at,
  c."content_id",
  rc."type" AS old_resource_type,
  rc."key" AS old_resource_key,
  rc."size" AS old_resource_size,
  c."product_id",
  rp."type" AS product_type,
  rp."status" AS product_status
FROM "Chapter" c
LEFT JOIN "Resource" rc ON rc."id" = c."content_id"
LEFT JOIN "Resource" rp ON rp."id" = c."product_id"
WHERE c."content_id" IS NOT NULL
  AND c."product_id" IS NOT NULL
ORDER BY c."work_id", c."id";

-- 关联全部 4 张宿主表，与迁移阶段 E 护栏保持口径对称。
SELECT
  '1C_legacy_archive_resources' AS check_id,
  r."id" AS resource_id,
  r."type",
  r."key",
  r."size",
  r."status" AS resource_status,
  u."id" AS user_id,
  w."id" AS work_id,
  t."id" AS tag_id,
  c."id" AS chapter_id,
  c."status" AS chapter_status,
  c."deleted_at" AS chapter_deleted_at,
  c."product_id" AS chapter_product_id
FROM "Resource" r
LEFT JOIN "User" u ON u."avatar_id" = r."id"
LEFT JOIN "Work" w ON w."cover_id" = r."id"
LEFT JOIN "Tag" t ON t."cover_id" = r."id"
LEFT JOIN "Chapter" c ON c."content_id" = r."id" OR c."product_id" = r."id"
WHERE r."type" IN ('Manga', 'Novel')
ORDER BY r."id";

SELECT
  '2_empty_published_works' AS check_id,
  w."id" AS work_id,
  w."title",
  w."content_type",
  COUNT(c."id") FILTER (WHERE c."deleted_at" IS NULL)::bigint AS active_total_chapters,
  COUNT(c."id") FILTER (WHERE c."deleted_at" IS NOT NULL)::bigint AS deleted_chapters
FROM "Work" w
LEFT JOIN "Chapter" c ON c."work_id" = w."id"
WHERE w."deleted_at" IS NULL
  AND w."status" = 'Enable'
GROUP BY w."id", w."title", w."content_type"
HAVING COUNT(c."id") FILTER (WHERE c."deleted_at" IS NULL AND c."status" = 'Enable') = 0
ORDER BY w."id";

SELECT
  '3A_dup_active_user_username' AS check_id,
  u."username",
  COUNT(*)::bigint AS dup_count,
  ARRAY_AGG(u."id" ORDER BY u."id") AS ids
FROM "User" u
WHERE u."deleted_at" IS NULL
GROUP BY u."username"
HAVING COUNT(*) > 1;

SELECT
  '3B_dup_active_work_title' AS check_id,
  w."title",
  COUNT(*)::bigint AS dup_count,
  ARRAY_AGG(w."id" ORDER BY w."id") AS ids
FROM "Work" w
WHERE w."deleted_at" IS NULL
GROUP BY w."title"
HAVING COUNT(*) > 1;

SELECT
  '3C_dup_active_chapter_title' AS check_id,
  c."work_id",
  c."title",
  COUNT(*)::bigint AS dup_count,
  ARRAY_AGG(c."id" ORDER BY c."id") AS ids
FROM "Chapter" c
WHERE c."deleted_at" IS NULL
GROUP BY c."work_id", c."title"
HAVING COUNT(*) > 1;

SELECT
  '3D_dup_active_tag_lower_name' AS check_id,
  LOWER(t."content") AS normalized_name,
  COUNT(*)::bigint AS dup_count,
  ARRAY_AGG(t."id" ORDER BY t."id") AS ids,
  ARRAY_AGG(t."content" ORDER BY t."id") AS raw_names
FROM "Tag" t
WHERE t."deleted_at" IS NULL
GROUP BY LOWER(t."content")
HAVING COUNT(*) > 1;

SELECT
  '4A_dup_resource_key' AS check_id,
  r."key",
  COUNT(*)::bigint AS dup_count,
  ARRAY_AGG(r."id" ORDER BY r."id") AS ids
FROM "Resource" r
GROUP BY r."key"
HAVING COUNT(*) > 1;

SELECT
  '4B_dup_tag_cover_id' AS check_id,
  t."cover_id",
  COUNT(*)::bigint AS dup_count,
  ARRAY_AGG(t."id" ORDER BY t."id") AS tag_ids
FROM "Tag" t
WHERE t."cover_id" IS NOT NULL
GROUP BY t."cover_id"
HAVING COUNT(*) > 1;

SELECT
  '4C_cross_table_shared_resources' AS check_id,
  refs."resource_id",
  COUNT(*)::bigint AS ref_count,
  ARRAY_AGG(refs."source" ORDER BY refs."source") AS ref_sources
FROM (
  SELECT "avatar_id" AS resource_id, 'User:' || "id" || CASE WHEN "deleted_at" IS NOT NULL THEN '(deleted)' ELSE '' END AS source
  FROM "User" WHERE "avatar_id" IS NOT NULL
  UNION ALL
  SELECT "cover_id", 'Work:' || "id" || CASE WHEN "deleted_at" IS NOT NULL THEN '(deleted)' ELSE '' END
  FROM "Work" WHERE "cover_id" IS NOT NULL
  UNION ALL
  SELECT "cover_id", 'Tag:' || "id" || CASE WHEN "deleted_at" IS NOT NULL THEN '(deleted)' ELSE '' END
  FROM "Tag" WHERE "cover_id" IS NOT NULL
  UNION ALL
  SELECT "product_id", 'Chapter:' || "id" || CASE WHEN "deleted_at" IS NOT NULL THEN '(deleted)' ELSE '' END
  FROM "Chapter" WHERE "product_id" IS NOT NULL
) refs
GROUP BY refs."resource_id"
HAVING COUNT(*) > 1
ORDER BY refs."resource_id";

SELECT
  '5A_invalid_upload_batch_uuid' AS check_id,
  b."id"
FROM "UploadBatch" b
WHERE b."id" !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

SELECT
  '5B_invalid_upload_batch_chapter_uuid' AS check_id,
  bc."id",
  bc."batch_id"
FROM "UploadBatchChapter" bc
WHERE bc."batch_id" !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';

SELECT
  '5C_dangling_upload_batch_owner' AS check_id,
  b."id" AS batch_id,
  b."owner_id"
FROM "UploadBatch" b
LEFT JOIN "User" u ON u."id" = b."owner_id"
WHERE u."id" IS NULL;

SELECT
  '5D_dangling_upload_batch_work' AS check_id,
  b."id" AS batch_id,
  b."work_id"
FROM "UploadBatch" b
LEFT JOIN "Work" w ON w."id" = b."work_id"
WHERE w."id" IS NULL;

SELECT
  '5E_dangling_upload_batch_target_chapter' AS check_id,
  bc."id" AS batch_chapter_id,
  bc."batch_id",
  bc."target_chapter_id"
FROM "UploadBatchChapter" bc
LEFT JOIN "Chapter" c ON c."id" = bc."target_chapter_id"
WHERE bc."target_chapter_id" IS NOT NULL
  AND c."id" IS NULL;

SELECT
  '5F_dangling_upload_batch_created_chapter' AS check_id,
  bc."id" AS batch_chapter_id,
  bc."batch_id",
  bc."chapter_id"
FROM "UploadBatchChapter" bc
LEFT JOIN "Chapter" c ON c."id" = bc."chapter_id"
WHERE bc."chapter_id" IS NOT NULL
  AND c."id" IS NULL;

SELECT
  '6A_active_enable_chapter_without_product' AS check_id,
  c."id" AS chapter_id,
  c."work_id",
  c."title",
  c."content_id",
  c."product_id"
FROM "Chapter" c
WHERE c."deleted_at" IS NULL
  AND c."status" = 'Enable'
  AND c."product_id" IS NULL
ORDER BY c."id";

SELECT
  '6B_negative_chapter_total_page' AS check_id,
  c."id" AS chapter_id,
  c."total_page"
FROM "Chapter" c
WHERE c."total_page" < 0;

SELECT
  '6C_negative_resource_size' AS check_id,
  r."id" AS resource_id,
  r."key",
  r."size"
FROM "Resource" r
WHERE r."size" < 0;

SELECT
  '6D_non_positive_legacy_priority_count' AS check_id,
  COUNT(*)::bigint AS chapter_count
FROM "Chapter" c
WHERE c."priority" <= 0;

SELECT
  '7A_soft_deleted_work_tags_count' AS check_id,
  COUNT(*)::bigint AS stale_work_tags_count
FROM "WorkTags" wt
JOIN "Work" w ON w."id" = wt."work_id"
WHERE w."deleted_at" IS NOT NULL;

SELECT
  '7B_soft_deleted_entity_bound_resources' AS check_id,
  src."entity",
  src."entity_id",
  src."resource_id",
  r."type" AS resource_type,
  r."key" AS resource_key,
  r."status" AS resource_status
FROM (
  SELECT 'User.avatar_id' AS entity, u."id" AS entity_id, u."avatar_id" AS resource_id
  FROM "User" u WHERE u."deleted_at" IS NOT NULL AND u."avatar_id" IS NOT NULL
  UNION ALL
  SELECT 'Work.cover_id', w."id", w."cover_id"
  FROM "Work" w WHERE w."deleted_at" IS NOT NULL AND w."cover_id" IS NOT NULL
  UNION ALL
  SELECT 'Tag.cover_id', t."id", t."cover_id"
  FROM "Tag" t WHERE t."deleted_at" IS NOT NULL AND t."cover_id" IS NOT NULL
  UNION ALL
  SELECT 'Chapter.product_id', c."id", c."product_id"
  FROM "Chapter" c WHERE c."deleted_at" IS NOT NULL AND c."product_id" IS NOT NULL
  UNION ALL
  SELECT 'Chapter.content_id', c."id", c."content_id"
  FROM "Chapter" c WHERE c."deleted_at" IS NOT NULL AND c."content_id" IS NOT NULL
) src
JOIN "Resource" r ON r."id" = src."resource_id"
ORDER BY src."entity", src."entity_id";

SELECT '7C_legacy_and_core_row_counts' AS check_id, 'User' AS table_name, COUNT(*)::bigint AS row_count FROM "User"
UNION ALL SELECT '7C_legacy_and_core_row_counts', 'Work', COUNT(*)::bigint FROM "Work"
UNION ALL SELECT '7C_legacy_and_core_row_counts', 'Chapter', COUNT(*)::bigint FROM "Chapter"
UNION ALL SELECT '7C_legacy_and_core_row_counts', 'Tag', COUNT(*)::bigint FROM "Tag"
UNION ALL SELECT '7C_legacy_and_core_row_counts', 'WorkTags', COUNT(*)::bigint FROM "WorkTags"
UNION ALL SELECT '7C_legacy_and_core_row_counts', 'Resource', COUNT(*)::bigint FROM "Resource"
UNION ALL SELECT '7C_legacy_and_core_row_counts', 'UploadBatch', COUNT(*)::bigint FROM "UploadBatch"
UNION ALL SELECT '7C_legacy_and_core_row_counts', 'UploadBatchChapter', COUNT(*)::bigint FROM "UploadBatchChapter"
UNION ALL SELECT '7C_legacy_and_core_row_counts', 'AnalyticsEvent', COUNT(*)::bigint FROM "AnalyticsEvent"
UNION ALL SELECT '7C_legacy_and_core_row_counts', 'Feedback', COUNT(*)::bigint FROM "Feedback"
UNION ALL SELECT '7C_legacy_and_core_row_counts', 'ReaderClassificationSubmission', COUNT(*)::bigint FROM "ReaderClassificationSubmission"
UNION ALL SELECT '7C_legacy_and_core_row_counts', 'ReaderClassificationSubmissionTag', COUNT(*)::bigint FROM "ReaderClassificationSubmissionTag"
UNION ALL SELECT '7C_legacy_and_core_row_counts', 'WorkType', COUNT(*)::bigint FROM "WorkType"
UNION ALL SELECT '7C_legacy_and_core_row_counts', 'DeadMessage', COUNT(*)::bigint FROM "DeadMessage"
ORDER BY table_name;

SELECT
  '7D_optional_and_drift_tables' AS check_id,
  expected.table_name,
  (t.table_name IS NOT NULL) AS exists_in_public
FROM (
  VALUES
    ('RefreshSession'),
    ('WorkHourlyMetric'),
    ('WorkMetricBucket'),
    ('WorkVisitDaily'),
    ('WorkVisitReceipt'),
    ('_prisma_migrations')
) AS expected(table_name)
LEFT JOIN information_schema.tables t
  ON t.table_schema = 'public'
  AND t.table_name = expected.table_name
ORDER BY expected.table_name;

-- 存在 _prisma_migrations 时检出未完成失败记录及 PR #53 分叉记录（空库/PGlite 返回 NULL）。
SELECT
  '7E_prisma_migrations_failed_or_diverged' AS check_id,
  CASE
    WHEN to_regclass('public."_prisma_migrations"') IS NULL THEN NULL
    ELSE NULLIF(
      TRIM(
        query_to_xml(
          'SELECT migration_name, finished_at, rolled_back_at FROM public."_prisma_migrations" WHERE finished_at IS NULL OR migration_name = ''20261201050000_add_work_hourly_metrics'' ORDER BY started_at',
          false,
          true,
          ''
        )::text
      ),
      ''
    )
  END AS inspection_xml;

SELECT
  '8_work_hourly_metric_columns' AS check_id,
  column_name,
  data_type,
  datetime_precision,
  is_nullable,
  column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'WorkHourlyMetric'
ORDER BY ordinal_position;

SELECT
  '9A_analytics_partitions' AS check_id,
  c.relname AS partition_name
FROM pg_inherits i
JOIN pg_class c ON c.oid = i.inhrelid
WHERE i.inhparent = '"AnalyticsEvent"'::regclass
ORDER BY c.relname;

SELECT
  '9B_analytics_summary' AS check_id,
  (SELECT COUNT(*)::integer FROM pg_inherits WHERE inhparent = '"AnalyticsEvent"'::regclass) AS partition_count,
  (SELECT COUNT(*)::integer FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'AnalyticsEvent') AS parent_index_count,
  COUNT(*)::bigint AS total_rows,
  MIN("received_at") AS min_received_at,
  MAX("received_at") AS max_received_at
FROM "AnalyticsEvent";

SHOW timezone;

SELECT
  '10A_recent_work_naive_timestamps' AS check_id,
  w."id",
  w."created_at" AS naive_created_at,
  w."updated_at" AS naive_updated_at
FROM "Work" w
ORDER BY w."id" DESC
LIMIT 5;

SELECT
  '10B_recent_analytics_tz_timestamps' AS check_id,
  a."id",
  a."event_type",
  a."received_at" AS tz_received_at
FROM "AnalyticsEvent" a
ORDER BY a."received_at" DESC
LIMIT 5;

COMMIT;
