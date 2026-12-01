CREATE TABLE "WorkHourlyMetric" (
    "stat_hour" TIMESTAMPTZ(0) NOT NULL,
    "work_id" INTEGER NOT NULL,
    "detail_views" BIGINT NOT NULL,
    "chapter_views" BIGINT NOT NULL,
    "chapter_completions" BIGINT NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkHourlyMetric_pkey" PRIMARY KEY ("stat_hour", "work_id")
);
