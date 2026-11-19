-- 读者收藏；独立于浏览历史，取消收藏不删除浏览记录。
CREATE TABLE "ReaderFavorite" (
  "id" SERIAL NOT NULL, -- 收藏编号
  "reader_id" INTEGER NOT NULL, -- 服务端会话中的读者编号
  "work_id" INTEGER NOT NULL, -- 收藏作品编号
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 首次收藏的服务器时间
  CONSTRAINT "ReaderFavorite_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ReaderFavorite_reader_id_fkey" FOREIGN KEY ("reader_id") REFERENCES "Reader"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ReaderFavorite_work_id_fkey" FOREIGN KEY ("work_id") REFERENCES "Work"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
-- 并发收藏唯一，列表按时间稳定分页。
CREATE UNIQUE INDEX "ReaderFavorite_reader_id_work_id_key" ON "ReaderFavorite"("reader_id", "work_id");
CREATE INDEX "ReaderFavorite_reader_id_created_at_id_idx" ON "ReaderFavorite"("reader_id", "created_at", "id");
COMMENT ON TABLE "ReaderFavorite" IS '读者收藏；同一读者每部作品仅一条，与管理员及浏览记录隔离';
COMMENT ON COLUMN "ReaderFavorite"."id" IS '收藏编号，自动递增';
COMMENT ON COLUMN "ReaderFavorite"."reader_id" IS '所属读者编号，仅由服务端会话确定';
COMMENT ON COLUMN "ReaderFavorite"."work_id" IS '收藏作品编号，关联 Work';
COMMENT ON COLUMN "ReaderFavorite"."created_at" IS '首次收藏的服务器时间；重复收藏不更新时间';
