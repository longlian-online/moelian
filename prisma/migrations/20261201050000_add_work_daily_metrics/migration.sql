CREATE TABLE "WorkDailyMetric" (
    "stat_date" DATE NOT NULL,
    "work_id" INTEGER NOT NULL,
    "detail_views" BIGINT NOT NULL,
    "chapter_views" BIGINT NOT NULL,
    "chapter_completions" BIGINT NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkDailyMetric_pkey" PRIMARY KEY ("stat_date", "work_id")
);
