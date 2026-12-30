-- Work.length_type 默认归类为 Short（由已发布章节总页数/总字数自动维护）
ALTER TABLE "Work" ALTER COLUMN "length_type" SET DEFAULT 'Short';

-- 补齐公开列表按正式上架时间倒序排序的复合索引
CREATE INDEX "Work_content_type_status_deleted_at_published_at_idx"
  ON "Work"("content_type", "status", "deleted_at", "published_at" DESC);

-- 兜底回填历史已发布作品缺失的首次上架时间
UPDATE "Work"
SET "published_at" = COALESCE("last_chapter_published_at", "created_at")
WHERE "status" = 'Published'
  AND "deleted_at" IS NULL
  AND "published_at" IS NULL;

-- 按已发布且未删除章节的内容体量重算全站未删除作品的篇幅分类
-- 漫画：< 100 页 Short，100~499 页 Medium，>= 500 页 Long
-- 小说：< 30,000 字 Short，30,000~119,999 字 Medium，>= 120,000 字 Long
WITH volume_stats AS (
  SELECT
    "work_id",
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
          WHEN COALESCE(s.total_pages, 0) >= 500 THEN 'Long'::"LengthType"
          WHEN COALESCE(s.total_pages, 0) >= 100 THEN 'Medium'::"LengthType"
          ELSE 'Short'::"LengthType"
        END
      ELSE
        CASE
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
