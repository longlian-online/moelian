-- CreateEnum
CREATE TYPE "RecommendationExclusionReason" AS ENUM ('Dismissed', 'Completed', 'Bookshelf');

-- CreateTable
CREATE TABLE "AppConfig" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "note" TEXT NOT NULL DEFAULT '',
    "operator_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "AppConfig_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "AppConfigHistory" (
    "id" SERIAL NOT NULL,
    "config_key" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "value" JSONB NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "operator_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AppConfigHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecommendationExclusion" (
    "id" SERIAL NOT NULL,
    "subject_key" TEXT NOT NULL,
    "work_id" INTEGER NOT NULL,
    "reason" "RecommendationExclusionReason" NOT NULL DEFAULT 'Dismissed',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecommendationExclusion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Work_status_deleted_at_content_type_id_idx" ON "Work"("status", "deleted_at", "content_type", "id" DESC);

-- CreateIndex
CREATE INDEX "AppConfigHistory_config_key_created_at_idx" ON "AppConfigHistory"("config_key", "created_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "AppConfigHistory_config_key_version_key" ON "AppConfigHistory"("config_key", "version");

-- CreateIndex
CREATE INDEX "RecommendationExclusion_subject_key_idx" ON "RecommendationExclusion"("subject_key");

-- CreateIndex
CREATE INDEX "RecommendationExclusion_work_id_reason_idx" ON "RecommendationExclusion"("work_id", "reason");

-- CreateIndex
CREATE UNIQUE INDEX "RecommendationExclusion_subject_key_work_id_key" ON "RecommendationExclusion"("subject_key", "work_id");

-- AddForeignKey
ALTER TABLE "AppConfig" ADD CONSTRAINT "AppConfig_operator_id_fkey" FOREIGN KEY ("operator_id") REFERENCES "Admin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppConfigHistory" ADD CONSTRAINT "AppConfigHistory_config_key_fkey" FOREIGN KEY ("config_key") REFERENCES "AppConfig"("key") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AppConfigHistory" ADD CONSTRAINT "AppConfigHistory_operator_id_fkey" FOREIGN KEY ("operator_id") REFERENCES "Admin"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecommendationExclusion" ADD CONSTRAINT "RecommendationExclusion_work_id_fkey" FOREIGN KEY ("work_id") REFERENCES "Work"("id") ON DELETE CASCADE ON UPDATE CASCADE;
