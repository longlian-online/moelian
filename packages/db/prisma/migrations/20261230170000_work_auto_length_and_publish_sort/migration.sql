-- 防止长事务持锁导致 Work 表读写级联阻塞
SET LOCAL lock_timeout = '10s';

-- Work.length_type 默认归类为 Short（由已发布章节总页数/总字数自动维护）
ALTER TABLE "Work" ALTER COLUMN "length_type" SET DEFAULT 'Short';

-- 补齐公开列表按正式上架时间倒序排序的部分复合索引（匹配 WHERE deleted_at IS NULL 与 ORDER BY published_at DESC NULLS LAST, id DESC）
CREATE INDEX "Work_content_type_status_published_at_active_idx"
  ON "Work"("content_type", "status", "published_at" DESC NULLS LAST, "id" DESC)
  WHERE "deleted_at" IS NULL;

-- 兜底回填历史已发布作品缺失的首次上架时间（优先取最早已发布章节时间，保持首次上架语义）
WITH first_publish_stats AS (
  SELECT
    "work_id",
    MIN("published_at") AS first_chapter_published_at
  FROM "Chapter"
  WHERE "status" = 'Published'
    AND "deleted_at" IS NULL
  GROUP BY "work_id"
)
UPDATE "Work" w
SET "published_at" = COALESCE(s.first_chapter_published_at, w."last_chapter_published_at", w."created_at")
FROM first_publish_stats s
WHERE w."id" = s."work_id"
  AND w."status" = 'Published'
  AND w."deleted_at" IS NULL
  AND w."published_at" IS NULL;

UPDATE "Work"
SET "published_at" = COALESCE("last_chapter_published_at", "created_at")
WHERE "status" = 'Published'
  AND "deleted_at" IS NULL
  AND "published_at" IS NULL;

-- 按已发布且未删除章节的内容体量重算全站未删除作品的篇幅分类
-- 漫画：< 100 页 Short，100~499 页 Medium，>= 500 页 Long
-- 小说：< 30,000 字 Short，30,000~119,999 字 Medium，>= 120,000 字 Long
-- 防呆保护：若作品存在已发布章节但对应体量列全缺失（漫画全 NULL/0、小说全 NULL），跳过覆盖以防不可逆误降档
WITH volume_stats AS (
  SELECT
    "work_id",
    COUNT(*)::integer AS published_chapter_count,
    COUNT(*) FILTER (WHERE "page_count" > 0)::integer AS positive_page_chapter_count,
    COUNT(*) FILTER (WHERE "word_count" IS NOT NULL)::integer AS counted_word_chapter_count,
    COALESCE(SUM("page_count"), 0)::bigint AS total_pages,
    COALESCE(SUM("word_count"), 0)::bigint AS total_words
  FROM "Chapter"
  WHERE "status" = 'Published'
    AND "deleted_at" IS NULL
  GROUP BY "work_id"
),
computed AS (
  SELECT
    w."id",
    CASE
      WHEN w."content_type" = 'Manga' THEN
        CASE
          WHEN COALESCE(s.published_chapter_count, 0) > 0
            AND COALESCE(s.positive_page_chapter_count, 0) = 0
            THEN w."length_type"
          WHEN COALESCE(s.total_pages, 0) >= 500 THEN 'Long'::"LengthType"
          WHEN COALESCE(s.total_pages, 0) >= 100 THEN 'Medium'::"LengthType"
          ELSE 'Short'::"LengthType"
        END
      ELSE
        CASE
          WHEN COALESCE(s.published_chapter_count, 0) > 0
            AND COALESCE(s.counted_word_chapter_count, 0) = 0
            THEN w."length_type"
          WHEN COALESCE(s.total_words, 0) >= 120000 THEN 'Long'::"LengthType"
          WHEN COALESCE(s.total_words, 0) >= 30000 THEN 'Medium'::"LengthType"
          ELSE 'Short'::"LengthType"
        END
    END AS next_length_type
  FROM "Work" w
  LEFT JOIN volume_stats s ON s."work_id" = w."id"
  WHERE w."deleted_at" IS NULL
)
UPDATE "Work" w
SET "length_type" = c.next_length_type
FROM computed c
WHERE w."id" = c."id"
  AND w."length_type" IS DISTINCT FROM c.next_length_type;
