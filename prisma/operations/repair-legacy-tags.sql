-- 只适用于仍完整保留旧 Tag(label, work_id) 的数据库。
-- 人工备份、审核后执行；不在自动迁移目录中扫描，不自动标记迁移成功。
BEGIN;
SET LOCAL lock_timeout = '10s';

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'Tag' AND column_name = 'label'
    ) OR EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'Tag' AND column_name = 'content'
    ) OR to_regclass('"WorkTags"') IS NOT NULL THEN
        RAISE EXCEPTION 'Expected untouched legacy Tag schema. Inspect partial or already completed migrations manually.';
    END IF;
END $$;

-- 转换期间暂停应用写入，锁阻止并发标签修改造成关联遗漏。
LOCK TABLE "Tag", "Work" IN SHARE ROW EXCLUSIVE MODE;
ALTER TYPE "ResourceType" ADD VALUE IF NOT EXISTS 'ExtractNovel';
ALTER TABLE "Tag"
    ADD COLUMN "content" TEXT,
    ADD COLUMN "cover_id" INTEGER,
    ADD COLUMN "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN "deleted_at" TIMESTAMP(3),
    ADD COLUMN "updated_at" TIMESTAMP(3);
UPDATE "Tag" SET "content" = "label";

CREATE TABLE "WorkTags" (
    "id" SERIAL NOT NULL,
    "work_id" INTEGER NOT NULL,
    "tag_id" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WorkTags_pkey" PRIMARY KEY ("id")
);

-- 相同标签名合并到最小 ID，保留所有作品关联；不做 trim/大小写归一化。
INSERT INTO "WorkTags" ("work_id", "tag_id")
SELECT DISTINCT old."work_id", canonical.id
FROM "Tag" old
JOIN (SELECT "content", min("id") AS id FROM "Tag" GROUP BY "content") canonical
    ON old."content" = canonical."content"
WHERE old."work_id" IS NOT NULL;

DELETE FROM "Tag" duplicate
USING "Tag" canonical
WHERE duplicate."content" = canonical."content" AND duplicate."id" > canonical."id";

ALTER TABLE "Tag"
    DROP CONSTRAINT "Tag_work_id_fkey",
    DROP COLUMN "label",
    DROP COLUMN "work_id",
    ALTER COLUMN "content" SET NOT NULL;
CREATE UNIQUE INDEX "Tag_content_key" ON "Tag"("content");
CREATE UNIQUE INDEX "WorkTags_work_id_tag_id_key" ON "WorkTags"("work_id", "tag_id");
ALTER TABLE "Tag" ADD CONSTRAINT "Tag_cover_id_fkey" FOREIGN KEY ("cover_id") REFERENCES "Resource"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "WorkTags" ADD CONSTRAINT "WorkTags_work_id_fkey" FOREIGN KEY ("work_id") REFERENCES "Work"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WorkTags" ADD CONSTRAINT "WorkTags_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "Tag"("id") ON DELETE CASCADE ON UPDATE CASCADE;
COMMIT;
