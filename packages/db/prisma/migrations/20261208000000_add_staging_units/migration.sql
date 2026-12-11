-- CreateEnum
CREATE TYPE "StagingUnitStatus" AS ENUM ('Uploading', 'Ready', 'Promoted', 'Discarded', 'Expired');

-- CreateTable
CREATE TABLE "StagingUnit" (
    "id" UUID NOT NULL,
    "request_id" TEXT NOT NULL,
    "batch_key" UUID,
    "source_bundle_name" TEXT,
    "uploader_id" INTEGER NOT NULL,
    "content_type" "ContentType" NOT NULL,
    "status" "StagingUnitStatus" NOT NULL DEFAULT 'Uploading',
    "work_id" INTEGER,
    "target_chapter_id" INTEGER,
    "original_product_id" INTEGER,
    "promoted_chapter_id" INTEGER,
    "title" TEXT NOT NULL,
    "sort_hint" INTEGER NOT NULL DEFAULT 0,
    "suggested_meta" JSONB,
    "prefix" TEXT NOT NULL,
    "files" JSONB NOT NULL,
    "page_count" INTEGER,
    "word_count" INTEGER,
    "version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "cleaned_at" TIMESTAMPTZ(3),

    CONSTRAINT "StagingUnit_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "StagingUnit_prefix_key" ON "StagingUnit"("prefix");

-- CreateIndex
CREATE INDEX "StagingUnit_status_expires_at_idx" ON "StagingUnit"("status", "expires_at");

-- CreateIndex
CREATE INDEX "StagingUnit_status_created_at_idx" ON "StagingUnit"("status", "created_at" DESC);

-- CreateIndex
CREATE INDEX "StagingUnit_work_id_status_idx" ON "StagingUnit"("work_id", "status");

-- CreateIndex
CREATE INDEX "StagingUnit_batch_key_idx" ON "StagingUnit"("batch_key");

-- CreateIndex
CREATE UNIQUE INDEX "StagingUnit_uploader_id_request_id_key" ON "StagingUnit"("uploader_id", "request_id");

-- AddForeignKey
ALTER TABLE "StagingUnit" ADD CONSTRAINT "StagingUnit_uploader_id_fkey" FOREIGN KEY ("uploader_id") REFERENCES "Admin"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StagingUnit" ADD CONSTRAINT "StagingUnit_work_id_fkey" FOREIGN KEY ("work_id") REFERENCES "Work"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StagingUnit" ADD CONSTRAINT "StagingUnit_target_chapter_id_fkey" FOREIGN KEY ("target_chapter_id") REFERENCES "Chapter"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StagingUnit" ADD CONSTRAINT "StagingUnit_promoted_chapter_id_fkey" FOREIGN KEY ("promoted_chapter_id") REFERENCES "Chapter"("id") ON DELETE SET NULL ON UPDATE CASCADE;
