SET LOCAL lock_timeout = '10s';

-- CreateTable
CREATE TABLE "UserShelfItem" (
    "user_id" INTEGER NOT NULL,
    "work_id" INTEGER NOT NULL,
    "saved_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserShelfItem_pkey" PRIMARY KEY ("user_id","work_id")
);

-- CreateTable
CREATE TABLE "UserReadingHistory" (
    "user_id" INTEGER NOT NULL,
    "work_id" INTEGER NOT NULL,
    "chapter_id" INTEGER,
    "manga_page_index" INTEGER,
    "manga_total_pages" INTEGER,
    "novel_percentage" DOUBLE PRECISION,
    "novel_anchor_index" INTEGER,
    "novel_offset_ratio" DOUBLE PRECISION,
    "last_read_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "UserReadingHistory_pkey" PRIMARY KEY ("user_id","work_id"),
    CONSTRAINT "UserReadingHistory_manga_pages_non_negative_check" CHECK (
        ("manga_page_index" IS NULL OR "manga_page_index" >= 0)
        AND ("manga_total_pages" IS NULL OR "manga_total_pages" >= 0)
    ),
    CONSTRAINT "UserReadingHistory_novel_position_range_check" CHECK (
        ("novel_percentage" IS NULL OR ("novel_percentage" >= 0 AND "novel_percentage" <= 1))
        AND ("novel_anchor_index" IS NULL OR "novel_anchor_index" >= 0)
        AND ("novel_offset_ratio" IS NULL OR ("novel_offset_ratio" >= 0 AND "novel_offset_ratio" <= 1))
    )
);

-- CreateIndex
CREATE INDEX "UserShelfItem_user_id_saved_at_work_id_idx" ON "UserShelfItem"("user_id", "saved_at" DESC, "work_id" DESC);

-- CreateIndex
CREATE INDEX "UserShelfItem_work_id_idx" ON "UserShelfItem"("work_id");

-- CreateIndex
CREATE INDEX "UserReadingHistory_user_id_last_read_at_work_id_idx" ON "UserReadingHistory"("user_id", "last_read_at" DESC, "work_id" DESC);

-- CreateIndex
CREATE INDEX "UserReadingHistory_work_id_idx" ON "UserReadingHistory"("work_id");

-- CreateIndex
CREATE INDEX "UserReadingHistory_chapter_id_idx" ON "UserReadingHistory"("chapter_id");

-- AddForeignKey
ALTER TABLE "UserShelfItem" ADD CONSTRAINT "UserShelfItem_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserShelfItem" ADD CONSTRAINT "UserShelfItem_work_id_fkey" FOREIGN KEY ("work_id") REFERENCES "Work"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserReadingHistory" ADD CONSTRAINT "UserReadingHistory_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserReadingHistory" ADD CONSTRAINT "UserReadingHistory_work_id_fkey" FOREIGN KEY ("work_id") REFERENCES "Work"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserReadingHistory" ADD CONSTRAINT "UserReadingHistory_chapter_id_fkey" FOREIGN KEY ("chapter_id") REFERENCES "Chapter"("id") ON DELETE SET NULL ON UPDATE CASCADE;
