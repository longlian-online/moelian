BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TYPE "WorkReviewState" AS ENUM ('Editing', 'Pending');

ALTER TABLE "User" ADD COLUMN "can_submit" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Work"
ADD COLUMN "submitter_id" INTEGER,
ADD COLUMN "review_state" "WorkReviewState" NOT NULL DEFAULT 'Editing',
ADD COLUMN "review_reason" TEXT,
ADD COLUMN "submitted_at" TIMESTAMPTZ(3),
ADD COLUMN "reviewed_at" TIMESTAMPTZ(3),
ADD COLUMN "reviewer_id" INTEGER,
ADD COLUMN "pending_entry" JSONB,
ADD COLUMN "pending_cover_id" INTEGER,
ADD COLUMN "taken_down_at" TIMESTAMPTZ(3),
ADD COLUMN "takedown_reason" TEXT,
ADD COLUMN "blocked" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "Chapter"
ADD COLUMN "pending_product_id" INTEGER,
ADD COLUMN "pending_page_count" INTEGER,
ADD COLUMN "pending_word_count" INTEGER;

CREATE INDEX "Work_submitter_id_status_idx" ON "Work"("submitter_id", "status");
CREATE INDEX "Work_submitter_id_review_state_idx" ON "Work"("submitter_id", "review_state");
CREATE UNIQUE INDEX "Work_pending_cover_id_key" ON "Work"("pending_cover_id");
CREATE UNIQUE INDEX "Chapter_pending_product_id_key" ON "Chapter"("pending_product_id");
CREATE INDEX "authorized_submitters" ON "User" ("id") WHERE can_submit AND deleted_at IS NULL;

ALTER TABLE "Work" ADD CONSTRAINT "Work_submitter_id_fkey" FOREIGN KEY ("submitter_id") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Work" ADD CONSTRAINT "Work_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "Admin"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Work" ADD CONSTRAINT "Work_pending_cover_id_fkey" FOREIGN KEY ("pending_cover_id") REFERENCES "Resource"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Chapter" ADD CONSTRAINT "Chapter_pending_product_id_fkey" FOREIGN KEY ("pending_product_id") REFERENCES "Resource"("id") ON DELETE SET NULL ON UPDATE CASCADE;

COMMIT;
