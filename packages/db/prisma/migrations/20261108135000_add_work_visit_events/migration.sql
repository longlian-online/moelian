CREATE TABLE "AnalyticsEvent" (
    "id" BIGSERIAL NOT NULL,
    "event_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "work_id" INTEGER,
    "chapter_id" INTEGER,
    "reading_attempt_id" UUID,
    "reading_session_id" UUID,
    "received_at" TIMESTAMPTZ(3) NOT NULL,
    "properties" JSONB NOT NULL DEFAULT '{}',
    CONSTRAINT "AnalyticsEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AnalyticsEvent_event_id_idx" ON "AnalyticsEvent"("event_id");
CREATE INDEX "AnalyticsEvent_received_at_idx" ON "AnalyticsEvent"("received_at");
CREATE INDEX "AnalyticsEvent_work_id_received_at_idx" ON "AnalyticsEvent"("work_id", "received_at");
CREATE INDEX "AnalyticsEvent_event_type_received_at_idx" ON "AnalyticsEvent"("event_type", "received_at");
CREATE INDEX "AnalyticsEvent_reading_attempt_id_idx" ON "AnalyticsEvent"("reading_attempt_id");
CREATE INDEX "AnalyticsEvent_reading_session_id_idx" ON "AnalyticsEvent"("reading_session_id");
