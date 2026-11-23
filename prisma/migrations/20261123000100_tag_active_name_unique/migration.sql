BEGIN;

-- 保留软删除记录，仅对正在使用的标签名称施加唯一约束。
CREATE UNIQUE INDEX "Tag_active_content_key" ON "Tag"("content") WHERE "deleted_at" IS NULL;
DROP INDEX "Tag_content_key";

COMMIT;
