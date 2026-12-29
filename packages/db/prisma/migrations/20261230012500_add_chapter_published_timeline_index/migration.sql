SET LOCAL lock_timeout = '10s';

-- CreateIndex
CREATE INDEX "Chapter_status_deleted_at_published_at_idx" ON "Chapter"("status", "deleted_at", "published_at" DESC);
