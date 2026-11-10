CREATE TYPE "UploadBatchStatus" AS ENUM ('Pending', 'Completed', 'Expired');
CREATE TABLE "UploadBatch" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "owner_id" INTEGER NOT NULL,
    "work_id" INTEGER NOT NULL,
    "content_type" "ContentType" NOT NULL,
    "status" "UploadBatchStatus" NOT NULL DEFAULT 'Pending',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "cleaned_at" TIMESTAMP(3),
    CONSTRAINT "UploadBatch_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "UploadBatchChapter" (
    "id" SERIAL NOT NULL,
    "batch_id" TEXT NOT NULL,
    "client_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "no" INTEGER NOT NULL,
    "target_chapter_id" INTEGER,
    "original_product_id" INTEGER,
    "original_content_id" INTEGER,
    "chapter_id" INTEGER,
    "prefix" TEXT NOT NULL,
    "files" JSONB NOT NULL,
    CONSTRAINT "UploadBatchChapter_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "UploadBatch_owner_id_request_id_key" ON "UploadBatch"("owner_id", "request_id");
CREATE INDEX "UploadBatch_status_expires_at_idx" ON "UploadBatch"("status", "expires_at");
CREATE INDEX "UploadBatch_work_id_idx" ON "UploadBatch"("work_id");
CREATE UNIQUE INDEX "UploadBatchChapter_prefix_key" ON "UploadBatchChapter"("prefix");
CREATE UNIQUE INDEX "UploadBatchChapter_batch_id_client_id_key" ON "UploadBatchChapter"("batch_id", "client_id");
ALTER TABLE "UploadBatchChapter" ADD CONSTRAINT "UploadBatchChapter_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "UploadBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Resource" ADD COLUMN "cleanup_claimed_at" TIMESTAMP(3);
