-- CreateTable
CREATE TABLE "RecommendationHourlyMetric" (
    "bucket_hour" TIMESTAMPTZ(0) NOT NULL,
    "content_type" VARCHAR(16) NOT NULL,
    "recall_source" VARCHAR(32) NOT NULL,
    "position_bucket" VARCHAR(16) NOT NULL,
    "impressions" BIGINT NOT NULL DEFAULT 0,
    "clicks" BIGINT NOT NULL DEFAULT 0,
    "chapter_views" BIGINT NOT NULL DEFAULT 0,
    "chapter_completions" BIGINT NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RecommendationHourlyMetric_pkey" PRIMARY KEY ("bucket_hour","content_type","recall_source","position_bucket")
);

-- CreateIndex
CREATE INDEX "RecommendationHourlyMetric_content_type_bucket_hour_idx" ON "RecommendationHourlyMetric"("content_type", "bucket_hour");
