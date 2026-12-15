SET LOCAL lock_timeout = '5s';

ALTER TABLE "AnalyticsEvent"
  ADD COLUMN "visit_id" UUID,
  ADD COLUMN "visitor_id" UUID;

CREATE INDEX "AnalyticsEvent_visit_id_received_at_idx"
  ON "AnalyticsEvent" ("visit_id", "received_at");

CREATE INDEX "AnalyticsEvent_visitor_id_received_at_idx"
  ON "AnalyticsEvent" ("visitor_id", "received_at");
