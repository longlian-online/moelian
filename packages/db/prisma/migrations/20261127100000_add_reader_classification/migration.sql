CREATE TYPE "ReaderClassificationScene" AS ENUM ('FirstChapter', 'SerialLatestChapter', 'CompletedLastChapter');

CREATE TABLE "ReaderClassificationSubmission" (
    "id" SERIAL NOT NULL,
    "work_id" INTEGER NOT NULL,
    "chapter_id" INTEGER NOT NULL,
    "scene" "ReaderClassificationScene" NOT NULL,
    "ending_tag_id" INTEGER,
    "request_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReaderClassificationSubmission_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ReaderClassificationSubmissionTag" (
    "submission_id" INTEGER NOT NULL,
    "tag_id" INTEGER NOT NULL,

    CONSTRAINT "ReaderClassificationSubmissionTag_pkey" PRIMARY KEY ("submission_id", "tag_id")
);

CREATE UNIQUE INDEX "ReaderClassificationSubmission_request_id_key" ON "ReaderClassificationSubmission"("request_id");

CREATE INDEX "ReaderClassificationSubmission_work_id_scene_idx" ON "ReaderClassificationSubmission"("work_id", "scene");

CREATE INDEX "ReaderClassificationSubmission_chapter_id_idx" ON "ReaderClassificationSubmission"("chapter_id");

CREATE INDEX "ReaderClassificationSubmissionTag_tag_id_idx" ON "ReaderClassificationSubmissionTag"("tag_id");

ALTER TABLE "ReaderClassificationSubmission" ADD CONSTRAINT "ReaderClassificationSubmission_work_id_fkey" FOREIGN KEY ("work_id") REFERENCES "Work"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ReaderClassificationSubmission" ADD CONSTRAINT "ReaderClassificationSubmission_chapter_id_fkey" FOREIGN KEY ("chapter_id") REFERENCES "Chapter"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ReaderClassificationSubmission" ADD CONSTRAINT "ReaderClassificationSubmission_ending_tag_id_fkey" FOREIGN KEY ("ending_tag_id") REFERENCES "Tag"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ReaderClassificationSubmissionTag" ADD CONSTRAINT "ReaderClassificationSubmissionTag_submission_id_fkey" FOREIGN KEY ("submission_id") REFERENCES "ReaderClassificationSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ReaderClassificationSubmissionTag" ADD CONSTRAINT "ReaderClassificationSubmissionTag_tag_id_fkey" FOREIGN KEY ("tag_id") REFERENCES "Tag"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
