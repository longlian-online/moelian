SET LOCAL lock_timeout = '10s';

-- CreateIndex
CREATE INDEX "UserShelfItem_saved_at_work_id_idx" ON "UserShelfItem"("saved_at", "work_id");
