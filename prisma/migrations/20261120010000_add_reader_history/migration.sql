-- 创建读者浏览记录表；同一个读者、同一部作品只保留一条记录。
CREATE TABLE "ReaderHistory" (
    "id" SERIAL NOT NULL, -- 记录编号，自动递增
    "reader_id" INTEGER NOT NULL, -- 所属读者编号
    "work_id" INTEGER NOT NULL, -- 浏览的作品编号
    "chapter_id" INTEGER, -- 最近阅读章节；仅浏览详情时为空
    "position" JSONB, -- 阅读位置；仅浏览详情时为空
    "last_viewed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, -- 最近打开时间
    "last_read_at" TIMESTAMP(3), -- 最近保存阅读进度的时间

    CONSTRAINT "ReaderHistory_pkey" PRIMARY KEY ("id"),

    -- 物理删除读者时一并删除记录；软删除不会触发。
    CONSTRAINT "ReaderHistory_reader_id_fkey"
        FOREIGN KEY ("reader_id") REFERENCES "Reader"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,

    -- 物理删除作品时一并删除记录；软删除不会触发。
    CONSTRAINT "ReaderHistory_work_id_fkey"
        FOREIGN KEY ("work_id") REFERENCES "Work"("id")
        ON DELETE CASCADE ON UPDATE CASCADE,

    -- 物理删除章节时清空章节编号，保留作品浏览记录。
    CONSTRAINT "ReaderHistory_chapter_id_fkey"
        FOREIGN KEY ("chapter_id") REFERENCES "Chapter"("id")
        ON DELETE SET NULL ON UPDATE CASCADE
);

-- 避免同一读者重复添加同一部作品。
CREATE UNIQUE INDEX "ReaderHistory_reader_id_work_id_key"
ON "ReaderHistory" ("reader_id", "work_id");

-- 用于按读者查询并按最近打开时间排序、分页。
CREATE INDEX "ReaderHistory_reader_id_last_viewed_at_id_idx"
ON "ReaderHistory" ("reader_id", "last_viewed_at", "id");

-- 持久化字段备注，可在数据库管理工具中查看。
COMMENT ON TABLE "ReaderHistory"
IS '读者浏览记录；打开作品详情即记录，开始阅读后补充章节与进度';
COMMENT ON COLUMN "ReaderHistory"."id"
IS '记录编号，自动递增';
COMMENT ON COLUMN "ReaderHistory"."reader_id"
IS '所属读者编号，关联 Reader；由服务端会话确定';
COMMENT ON COLUMN "ReaderHistory"."work_id"
IS '作品编号，关联 Work；同一读者每部作品仅保留一条记录';
COMMENT ON COLUMN "ReaderHistory"."chapter_id"
IS '最近阅读章节编号，关联 Chapter；仅浏览作品详情时为空';
COMMENT ON COLUMN "ReaderHistory"."position"
IS '阅读位置：漫画保存页码等信息，小说保存段落索引、偏移和比例；仅浏览详情时为空';
COMMENT ON COLUMN "ReaderHistory"."last_viewed_at"
IS '最近打开作品详情或阅读章节的服务器时间；再次打开详情不清空已有阅读进度';
COMMENT ON COLUMN "ReaderHistory"."last_read_at"
IS '最近保存阅读进度的服务器时间；尚未开始阅读时为空';
