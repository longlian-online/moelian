BEGIN;

SET LOCAL lock_timeout = '10s';

-- 阶段 A：事务内前置护栏，拦截活跃上架但缺失 product_id 的残章。
DO $$
DECLARE
  v_invalid_chapter_count BIGINT;
BEGIN
  SELECT COUNT(*) INTO v_invalid_chapter_count
  FROM "Chapter"
  WHERE "deleted_at" IS NULL
    AND "status" = 'Enable'
    AND "product_id" IS NULL;

  IF v_invalid_chapter_count > 0 THEN
    RAISE EXCEPTION
      'v2 原位迁移中止：存在 % 话未软删且 status=Enable 但 product_id IS NULL 的章节，请先按 v2-preflight-check.sql 清零。',
      v_invalid_chapter_count;
  END IF;
END $$;

-- 阶段 B：枚举演进（同事务 DML 严禁引用新增值 Cancelled）。
CREATE TYPE "AccountStatus" AS ENUM ('Active', 'Disabled');
CREATE TYPE "PublishStatus" AS ENUM ('Draft', 'Published');
CREATE TYPE "TagKind" AS ENUM ('Genre', 'Ending');
CREATE TYPE "ResourceStatus" AS ENUM ('Pending', 'Active');
ALTER TYPE "UploadBatchStatus" ADD VALUE 'Cancelled' BEFORE 'Expired';

-- 阶段 C：解耦旧外键与索引、原位改名、扩列、UTC 升型并幂等补齐 WorkHourlyMetric。
ALTER TABLE "Work" DROP CONSTRAINT "Work_type_id_fkey";
ALTER TABLE "Chapter" DROP CONSTRAINT "content_pk";
ALTER TABLE "UploadBatchChapter" DROP CONSTRAINT "UploadBatchChapter_batch_id_fkey";
ALTER TABLE "ReaderClassificationSubmission" DROP CONSTRAINT "ReaderClassificationSubmission_ending_tag_id_fkey";

DROP INDEX "Work_biz_no_key";
DROP INDEX "Chapter_biz_no_key";
DROP INDEX "Chapter_content_id_key";
DROP INDEX "UploadBatch_work_id_idx";
DROP INDEX "User_username_key";
DROP INDEX "User_username_idx";
DROP INDEX "Tag_content_key";

ALTER TABLE "User" RENAME TO "Admin";
ALTER TABLE "Admin" RENAME CONSTRAINT "User_pkey" TO "Admin_pkey";
ALTER SEQUENCE "User_id_seq" RENAME TO "Admin_id_seq";
ALTER INDEX "User_avatar_id_key" RENAME TO "Admin_avatar_id_key";
ALTER TABLE "Admin" RENAME CONSTRAINT "User_avatar_id_fkey" TO "Admin_avatar_id_fkey";

ALTER TABLE "RefreshSession" RENAME TO "AdminRefreshSession";
ALTER TABLE "AdminRefreshSession" RENAME COLUMN "user_id" TO "admin_id";
ALTER TABLE "AdminRefreshSession" RENAME CONSTRAINT "RefreshSession_pkey" TO "AdminRefreshSession_pkey";
ALTER INDEX "RefreshSession_token_hash_key" RENAME TO "AdminRefreshSession_token_hash_key";
ALTER INDEX "RefreshSession_user_id_revoked_at_idx" RENAME TO "AdminRefreshSession_admin_id_revoked_at_idx";
ALTER INDEX "RefreshSession_family_id_idx" RENAME TO "AdminRefreshSession_family_id_idx";
ALTER INDEX "RefreshSession_expires_at_idx" RENAME TO "AdminRefreshSession_expires_at_idx";
ALTER TABLE "AdminRefreshSession" RENAME CONSTRAINT "RefreshSession_user_id_fkey" TO "AdminRefreshSession_admin_id_fkey";

ALTER TABLE "WorkTags" RENAME TO "WorkTag";
ALTER TABLE "WorkTag" RENAME CONSTRAINT "WorkTags_work_id_fkey" TO "WorkTag_work_id_fkey";
ALTER TABLE "WorkTag" RENAME CONSTRAINT "WorkTags_tag_id_fkey" TO "WorkTag_tag_id_fkey";

ALTER TABLE "Tag" RENAME COLUMN "content" TO "name";

ALTER TABLE "Chapter" RENAME COLUMN "priority" TO "sort_order";
ALTER TABLE "Chapter" ALTER COLUMN "sort_order" DROP DEFAULT;
ALTER TABLE "Chapter" RENAME COLUMN "total_page" TO "page_count";
ALTER TABLE "Chapter" RENAME CONSTRAINT "product_pk" TO "Chapter_product_id_fkey";

ALTER TABLE "Work"
  ADD COLUMN "published_at" TIMESTAMPTZ(3),
  ADD COLUMN "last_chapter_published_at" TIMESTAMPTZ(3),
  ALTER COLUMN "description" SET DEFAULT '';

ALTER TABLE "Chapter"
  ADD COLUMN "word_count" INTEGER,
  ADD COLUMN "published_at" TIMESTAMPTZ(3);

ALTER TABLE "Tag"
  ADD COLUMN "kind" "TagKind" NOT NULL DEFAULT 'Genre';

ALTER TABLE "UploadBatchChapter"
  ADD COLUMN "sort_order" INTEGER;

UPDATE "Admin" SET "updated_at" = "created_at" WHERE "updated_at" IS NULL;
UPDATE "Work" SET "updated_at" = "created_at" WHERE "updated_at" IS NULL;
UPDATE "Chapter" SET "updated_at" = "created_at" WHERE "updated_at" IS NULL;
UPDATE "Tag" SET "updated_at" = "created_at" WHERE "updated_at" IS NULL;

ALTER TABLE "Admin"
  ALTER COLUMN "created_at" DROP DEFAULT,
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP,
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3) USING "updated_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "updated_at" SET NOT NULL,
  ALTER COLUMN "deleted_at" TYPE TIMESTAMPTZ(3) USING "deleted_at" AT TIME ZONE 'UTC';

ALTER TABLE "Work"
  ALTER COLUMN "created_at" DROP DEFAULT,
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP,
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3) USING "updated_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "updated_at" SET NOT NULL,
  ALTER COLUMN "deleted_at" TYPE TIMESTAMPTZ(3) USING "deleted_at" AT TIME ZONE 'UTC';

ALTER TABLE "Chapter"
  ALTER COLUMN "created_at" DROP DEFAULT,
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP,
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3) USING "updated_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "updated_at" SET NOT NULL,
  ALTER COLUMN "deleted_at" TYPE TIMESTAMPTZ(3) USING "deleted_at" AT TIME ZONE 'UTC';

ALTER TABLE "Tag"
  ALTER COLUMN "created_at" DROP DEFAULT,
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP,
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3) USING "updated_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "updated_at" SET NOT NULL,
  ALTER COLUMN "deleted_at" TYPE TIMESTAMPTZ(3) USING "deleted_at" AT TIME ZONE 'UTC';

ALTER TABLE "WorkTag"
  ALTER COLUMN "created_at" DROP DEFAULT,
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "Resource"
  ALTER COLUMN "created_at" DROP DEFAULT,
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP,
  ALTER COLUMN "updated_at" TYPE TIMESTAMPTZ(3) USING "updated_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "cleanup_claimed_at" TYPE TIMESTAMPTZ(3) USING "cleanup_claimed_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "size" TYPE BIGINT;

ALTER TABLE "UploadBatch"
  ALTER COLUMN "id" TYPE UUID USING "id"::uuid,
  ALTER COLUMN "created_at" DROP DEFAULT,
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP,
  ALTER COLUMN "expires_at" TYPE TIMESTAMPTZ(3) USING "expires_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "cleaned_at" TYPE TIMESTAMPTZ(3) USING "cleaned_at" AT TIME ZONE 'UTC';

ALTER TABLE "UploadBatchChapter"
  ALTER COLUMN "batch_id" TYPE UUID USING "batch_id"::uuid;

ALTER TABLE "Feedback"
  ALTER COLUMN "created_at" DROP DEFAULT,
  ALTER COLUMN "created_at" TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
  ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE IF NOT EXISTS "WorkHourlyMetric" (
  "stat_hour" TIMESTAMPTZ(0) NOT NULL,
  "work_id" INTEGER NOT NULL,
  "detail_views" BIGINT NOT NULL,
  "chapter_views" BIGINT NOT NULL,
  "chapter_completions" BIGINT NOT NULL,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "WorkHourlyMetric_pkey" PRIMARY KEY ("stat_hour", "work_id")
);

-- 阶段 D：按序执行 7 项安全回填。
-- 回填 1：Admin.status
ALTER TABLE "Admin"
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "AccountStatus" USING (
    CASE
      WHEN "status" = 'Enable' THEN 'Active'::"AccountStatus"
      ELSE 'Disabled'::"AccountStatus"
    END
  ),
  ALTER COLUMN "status" SET DEFAULT 'Active';

-- 回填 2：Tag.kind
UPDATE "Tag"
SET "kind" = 'Ending'
WHERE LOWER("name") IN ('he', 'be');

-- 回填 3：Chapter.sort_order（每部作品内活跃章 1..N 连续，软删章排后保持 > 0）
WITH ranked AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "work_id"
      ORDER BY ("deleted_at" IS NOT NULL) ASC, "sort_order" ASC, "id" ASC
    )::integer AS next_sort_order
  FROM "Chapter"
)
UPDATE "Chapter" c
SET "sort_order" = ranked.next_sort_order
FROM ranked
WHERE c."id" = ranked."id";

-- 回填 4：Chapter.published_at 与 Chapter.status（阶段 C 已保证 updated_at NOT NULL；历史小说 word_count 留 NULL）
UPDATE "Chapter"
SET "published_at" = CASE
  WHEN "deleted_at" IS NULL AND "status" = 'Enable' THEN "updated_at"
  ELSE NULL
END;

ALTER TABLE "Chapter"
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "PublishStatus" USING (
    CASE
      WHEN "deleted_at" IS NULL AND "status" = 'Enable' THEN 'Published'::"PublishStatus"
      ELSE 'Draft'::"PublishStatus"
    END
  ),
  ALTER COLUMN "status" SET DEFAULT 'Draft';

-- 回填 5：Work.published_at / last_chapter_published_at / status（空壳降 Draft；未软删草稿作保留已有已发布章的 last_chapter_published_at）
WITH chapter_pub_stats AS (
  SELECT
    "work_id",
    MIN("published_at") AS min_pub,
    MAX("published_at") AS max_pub
  FROM "Chapter"
  WHERE "deleted_at" IS NULL
    AND "status" = 'Published'
  GROUP BY "work_id"
)
UPDATE "Work" w
SET
  "published_at" = CASE
    WHEN w."deleted_at" IS NULL AND w."status" = 'Enable' THEN s.min_pub
    ELSE NULL
  END,
  "last_chapter_published_at" = CASE
    WHEN w."deleted_at" IS NULL THEN s.max_pub
    ELSE NULL
  END
FROM chapter_pub_stats s
WHERE w."id" = s."work_id";

ALTER TABLE "Work"
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "PublishStatus" USING (
    CASE
      WHEN "published_at" IS NOT NULL THEN 'Published'::"PublishStatus"
      ELSE 'Draft'::"PublishStatus"
    END
  ),
  ALTER COLUMN "status" SET DEFAULT 'Draft';

-- 回填 6：Resource.status 与软删实体资源解绑（刷新 updated_at 保留 30 分钟 GC 回滚窗）
ALTER TABLE "Resource"
  ALTER COLUMN "status" DROP DEFAULT,
  ALTER COLUMN "status" TYPE "ResourceStatus" USING (
    CASE
      WHEN "status" = 'Enable' THEN 'Active'::"ResourceStatus"
      ELSE 'Pending'::"ResourceStatus"
    END
  ),
  ALTER COLUMN "status" SET DEFAULT 'Pending';

WITH soft_deleted_bound_resources AS (
  SELECT "avatar_id" AS resource_id FROM "Admin" WHERE "deleted_at" IS NOT NULL AND "avatar_id" IS NOT NULL
  UNION
  SELECT "cover_id" AS resource_id FROM "Work" WHERE "deleted_at" IS NOT NULL AND "cover_id" IS NOT NULL
  UNION
  SELECT "cover_id" AS resource_id FROM "Tag" WHERE "deleted_at" IS NOT NULL AND "cover_id" IS NOT NULL
  UNION
  SELECT "product_id" AS resource_id FROM "Chapter" WHERE "deleted_at" IS NOT NULL AND "product_id" IS NOT NULL
)
UPDATE "Resource" r
SET
  "status" = 'Pending',
  "updated_at" = CURRENT_TIMESTAMP
FROM soft_deleted_bound_resources s
WHERE r."id" = s.resource_id
  AND NOT EXISTS (SELECT 1 FROM "Admin" a WHERE a."deleted_at" IS NULL AND a."avatar_id" = r."id")
  AND NOT EXISTS (SELECT 1 FROM "Work" w WHERE w."deleted_at" IS NULL AND w."cover_id" = r."id")
  AND NOT EXISTS (SELECT 1 FROM "Tag" t WHERE t."deleted_at" IS NULL AND t."cover_id" = r."id")
  AND NOT EXISTS (SELECT 1 FROM "Chapter" c WHERE c."deleted_at" IS NULL AND c."product_id" = r."id");

UPDATE "Admin" SET "avatar_id" = NULL WHERE "deleted_at" IS NOT NULL AND "avatar_id" IS NOT NULL;
UPDATE "Work" SET "cover_id" = NULL WHERE "deleted_at" IS NOT NULL AND "cover_id" IS NOT NULL;
UPDATE "Tag" SET "cover_id" = NULL WHERE "deleted_at" IS NOT NULL AND "cover_id" IS NOT NULL;
UPDATE "Chapter" SET "product_id" = NULL WHERE "deleted_at" IS NOT NULL AND "product_id" IS NOT NULL;

-- 回填 7：UploadBatch 关单、UploadBatchChapter.sort_order 回填与悬空章节外键置空
UPDATE "UploadBatch"
SET "status" = 'Expired'
WHERE "status" = 'Pending';

UPDATE "UploadBatchChapter"
SET "sort_order" = CASE
  WHEN jsonb_typeof("files") = 'array'
    AND jsonb_typeof("files"->0) = 'object'
    AND jsonb_typeof("files"->0->'chapterPriority') = 'number'
    AND ("files"->0->>'chapterPriority') ~ '^[1-9][0-9]*$'
    AND ("files"->0->>'chapterPriority')::numeric <= 2147483647
  THEN ("files"->0->>'chapterPriority')::integer
  ELSE GREATEST(1, "no" * 10)
END;

ALTER TABLE "UploadBatchChapter"
  ALTER COLUMN "sort_order" SET NOT NULL;

UPDATE "UploadBatchChapter" bc
SET "target_chapter_id" = NULL
WHERE bc."target_chapter_id" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "Chapter" c WHERE c."id" = bc."target_chapter_id");

UPDATE "UploadBatchChapter" bc
SET "chapter_id" = NULL
WHERE bc."chapter_id" IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM "Chapter" c WHERE c."id" = bc."chapter_id");

-- 阶段 E：僵尸表列清理、WorkTag 复合主键与枚举收口。
DELETE FROM "WorkTag" wt
USING "Work" w
WHERE wt."work_id" = w."id"
  AND w."deleted_at" IS NOT NULL;

ALTER TABLE "WorkTag" DROP CONSTRAINT "WorkTags_pkey";
DROP INDEX "WorkTags_work_id_tag_id_key";
ALTER TABLE "WorkTag" DROP COLUMN "id";
ALTER TABLE "WorkTag" ADD CONSTRAINT "WorkTag_pkey" PRIMARY KEY ("work_id", "tag_id");

ALTER TABLE "Admin" DROP COLUMN "role";

ALTER TABLE "Work"
  DROP COLUMN "type_id",
  DROP COLUMN "biz_no";

ALTER TABLE "Chapter"
  DROP COLUMN "biz_no",
  DROP COLUMN "no",
  DROP COLUMN "content_type",
  DROP COLUMN "content_id";

ALTER TABLE "Resource"
  DROP COLUMN "name",
  DROP COLUMN "ext";

ALTER TABLE "UploadBatchChapter"
  DROP COLUMN "no",
  DROP COLUMN "original_content_id";

DROP TABLE "WorkType";
DROP TABLE "DeadMessage";
DROP TABLE IF EXISTS "WorkMetricBucket", "WorkVisitDaily", "WorkVisitReceipt";

DO $$
DECLARE
  v_bound_legacy_count BIGINT;
BEGIN
  SELECT COUNT(*) INTO v_bound_legacy_count
  FROM "Resource" r
  WHERE r."type" IN ('Manga', 'Novel')
    AND (
      EXISTS (SELECT 1 FROM "Admin" a WHERE a."avatar_id" = r."id")
      OR EXISTS (SELECT 1 FROM "Work" w WHERE w."cover_id" = r."id")
      OR EXISTS (SELECT 1 FROM "Tag" t WHERE t."cover_id" = r."id")
      OR EXISTS (SELECT 1 FROM "Chapter" c WHERE c."product_id" = r."id")
    );

  IF v_bound_legacy_count > 0 THEN
    RAISE EXCEPTION
      'v2 原位迁移中止：存在 % 条 Manga/Novel 旧资源仍被主表外键引用。',
      v_bound_legacy_count;
  END IF;
END $$;

DELETE FROM "Resource"
WHERE "type" IN ('Manga', 'Novel');

CREATE TYPE "ResourceType_new" AS ENUM ('Avatar', 'Cover', 'ExtractManga', 'ExtractNovel');

ALTER TABLE "Resource"
  ALTER COLUMN "type" TYPE "ResourceType_new" USING ("type"::text::"ResourceType_new");

DROP TYPE "ResourceType";
ALTER TYPE "ResourceType_new" RENAME TO "ResourceType";

DROP TYPE "Role";
DROP TYPE "Status";

-- 阶段 F：终态索引、外键、4 条部分唯一索引、4 条 CHECK、15 分区断言与 ANALYZE。
CREATE INDEX "Admin_deleted_at_status_idx" ON "Admin"("deleted_at", "status");

CREATE INDEX "Work_content_type_status_deleted_at_last_chapter_published__idx"
  ON "Work"("content_type", "status", "deleted_at", "last_chapter_published_at" DESC);
CREATE INDEX "Work_content_type_status_deleted_at_created_at_idx"
  ON "Work"("content_type", "status", "deleted_at", "created_at" DESC);
CREATE INDEX "Work_deleted_at_status_content_type_serial_status_length_ty_idx"
  ON "Work"("deleted_at", "status", "content_type", "serial_status", "length_type");
CREATE INDEX "Work_creator_id_idx" ON "Work"("creator_id");

CREATE INDEX "Chapter_work_id_deleted_at_status_sort_order_id_idx"
  ON "Chapter"("work_id", "deleted_at", "status", "sort_order", "id");
CREATE INDEX "Chapter_work_id_deleted_at_published_at_idx"
  ON "Chapter"("work_id", "deleted_at", "published_at" DESC);
CREATE INDEX "Chapter_uploader_id_idx" ON "Chapter"("uploader_id");

CREATE UNIQUE INDEX "Tag_cover_id_key" ON "Tag"("cover_id");
CREATE INDEX "Tag_deleted_at_kind_idx" ON "Tag"("deleted_at", "kind");

CREATE INDEX "WorkTag_tag_id_idx" ON "WorkTag"("tag_id");

CREATE UNIQUE INDEX "Resource_key_key" ON "Resource"("key");
CREATE INDEX "Resource_status_updated_at_idx" ON "Resource"("status", "updated_at");

CREATE INDEX "UploadBatch_work_id_status_idx" ON "UploadBatch"("work_id", "status");

CREATE INDEX "UploadBatchChapter_target_chapter_id_idx"
  ON "UploadBatchChapter"("target_chapter_id");
CREATE INDEX "UploadBatchChapter_chapter_id_idx"
  ON "UploadBatchChapter"("chapter_id");

CREATE INDEX "ReaderClassificationSubmission_ending_tag_id_idx"
  ON "ReaderClassificationSubmission"("ending_tag_id");

CREATE INDEX "Feedback_created_at_idx" ON "Feedback"("created_at" DESC);

ALTER TABLE "UploadBatch"
  ADD CONSTRAINT "UploadBatch_owner_id_fkey"
  FOREIGN KEY ("owner_id") REFERENCES "Admin"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "UploadBatch"
  ADD CONSTRAINT "UploadBatch_work_id_fkey"
  FOREIGN KEY ("work_id") REFERENCES "Work"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "UploadBatchChapter"
  ADD CONSTRAINT "UploadBatchChapter_batch_id_fkey"
  FOREIGN KEY ("batch_id") REFERENCES "UploadBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "UploadBatchChapter"
  ADD CONSTRAINT "UploadBatchChapter_target_chapter_id_fkey"
  FOREIGN KEY ("target_chapter_id") REFERENCES "Chapter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "UploadBatchChapter"
  ADD CONSTRAINT "UploadBatchChapter_chapter_id_fkey"
  FOREIGN KEY ("chapter_id") REFERENCES "Chapter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ReaderClassificationSubmission"
  ADD CONSTRAINT "ReaderClassificationSubmission_ending_tag_id_fkey"
  FOREIGN KEY ("ending_tag_id") REFERENCES "Tag"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "Admin_username_active_key"
  ON "Admin"("username") WHERE "deleted_at" IS NULL;

CREATE UNIQUE INDEX "Work_title_active_key"
  ON "Work"("title") WHERE "deleted_at" IS NULL;

CREATE UNIQUE INDEX "Chapter_work_id_title_active_key"
  ON "Chapter"("work_id", "title") WHERE "deleted_at" IS NULL;

CREATE UNIQUE INDEX "Tag_name_active_key"
  ON "Tag"(LOWER("name")) WHERE "deleted_at" IS NULL;

ALTER TABLE "Chapter" ADD CONSTRAINT "Chapter_published_requires_product_check"
  CHECK ("deleted_at" IS NOT NULL OR "status" = 'Draft' OR "product_id" IS NOT NULL);

ALTER TABLE "Chapter" ADD CONSTRAINT "Chapter_sort_order_positive_check"
  CHECK ("sort_order" > 0);

ALTER TABLE "Chapter" ADD CONSTRAINT "Chapter_counts_non_negative_check"
  CHECK (
    ("page_count" IS NULL OR "page_count" >= 0)
    AND ("word_count" IS NULL OR "word_count" >= 0)
  );

ALTER TABLE "Resource" ADD CONSTRAINT "Resource_size_non_negative_check"
  CHECK ("size" >= 0);

DO $$
DECLARE
  v_missing_partitions TEXT;
BEGIN
  SELECT STRING_AGG(expected.name, ', ' ORDER BY expected.name) INTO v_missing_partitions
  FROM (
    VALUES
      ('AnalyticsEvent_202611'),
      ('AnalyticsEvent_202612'),
      ('AnalyticsEvent_202701'),
      ('AnalyticsEvent_202702'),
      ('AnalyticsEvent_202703'),
      ('AnalyticsEvent_202704'),
      ('AnalyticsEvent_202705'),
      ('AnalyticsEvent_202706'),
      ('AnalyticsEvent_202707'),
      ('AnalyticsEvent_202708'),
      ('AnalyticsEvent_202709'),
      ('AnalyticsEvent_202710'),
      ('AnalyticsEvent_202711'),
      ('AnalyticsEvent_202712'),
      ('AnalyticsEvent_default')
  ) AS expected(name)
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_inherits i
    JOIN pg_class c ON c.oid = i.inhrelid
    WHERE i.inhparent = '"AnalyticsEvent"'::regclass
      AND c.relname = expected.name
  );

  IF v_missing_partitions IS NOT NULL THEN
    RAISE EXCEPTION
      'v2 原位迁移中止：AnalyticsEvent 缺失基线月分区：%。',
      v_missing_partitions;
  END IF;
END $$;

ANALYZE;

COMMIT;
