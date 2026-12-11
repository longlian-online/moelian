BEGIN;

SET LOCAL lock_timeout = '10s';

-- 锁表并改名旧表，新建同名分区父表与 2026-11 ~ 2027-12 月分区（含 DEFAULT 兜底）。
LOCK TABLE "AnalyticsEvent" IN ACCESS EXCLUSIVE MODE;
ALTER TABLE "AnalyticsEvent" RENAME TO "AnalyticsEvent_old";

CREATE TABLE "AnalyticsEvent" (
    "id" BIGINT NOT NULL DEFAULT nextval('"AnalyticsEvent_id_seq"'::regclass),
    "event_id" UUID NOT NULL,
    "event_type" TEXT NOT NULL,
    "work_id" INTEGER,
    "chapter_id" INTEGER,
    "reading_attempt_id" UUID,
    "reading_session_id" UUID,
    "received_at" TIMESTAMPTZ(3) NOT NULL,
    "properties" JSONB NOT NULL DEFAULT '{}'
) PARTITION BY RANGE ("received_at");

CREATE TABLE "AnalyticsEvent_202611" PARTITION OF "AnalyticsEvent"
    FOR VALUES FROM ('2026-11-01 00:00:00+08:00') TO ('2026-12-01 00:00:00+08:00');
CREATE TABLE "AnalyticsEvent_202612" PARTITION OF "AnalyticsEvent"
    FOR VALUES FROM ('2026-12-01 00:00:00+08:00') TO ('2027-01-01 00:00:00+08:00');
CREATE TABLE "AnalyticsEvent_202701" PARTITION OF "AnalyticsEvent"
    FOR VALUES FROM ('2027-01-01 00:00:00+08:00') TO ('2027-02-01 00:00:00+08:00');
CREATE TABLE "AnalyticsEvent_202702" PARTITION OF "AnalyticsEvent"
    FOR VALUES FROM ('2027-02-01 00:00:00+08:00') TO ('2027-03-01 00:00:00+08:00');
CREATE TABLE "AnalyticsEvent_202703" PARTITION OF "AnalyticsEvent"
    FOR VALUES FROM ('2027-03-01 00:00:00+08:00') TO ('2027-04-01 00:00:00+08:00');
CREATE TABLE "AnalyticsEvent_202704" PARTITION OF "AnalyticsEvent"
    FOR VALUES FROM ('2027-04-01 00:00:00+08:00') TO ('2027-05-01 00:00:00+08:00');
CREATE TABLE "AnalyticsEvent_202705" PARTITION OF "AnalyticsEvent"
    FOR VALUES FROM ('2027-05-01 00:00:00+08:00') TO ('2027-06-01 00:00:00+08:00');
CREATE TABLE "AnalyticsEvent_202706" PARTITION OF "AnalyticsEvent"
    FOR VALUES FROM ('2027-06-01 00:00:00+08:00') TO ('2027-07-01 00:00:00+08:00');
CREATE TABLE "AnalyticsEvent_202707" PARTITION OF "AnalyticsEvent"
    FOR VALUES FROM ('2027-07-01 00:00:00+08:00') TO ('2027-08-01 00:00:00+08:00');
CREATE TABLE "AnalyticsEvent_202708" PARTITION OF "AnalyticsEvent"
    FOR VALUES FROM ('2027-08-01 00:00:00+08:00') TO ('2027-09-01 00:00:00+08:00');
CREATE TABLE "AnalyticsEvent_202709" PARTITION OF "AnalyticsEvent"
    FOR VALUES FROM ('2027-09-01 00:00:00+08:00') TO ('2027-10-01 00:00:00+08:00');
CREATE TABLE "AnalyticsEvent_202710" PARTITION OF "AnalyticsEvent"
    FOR VALUES FROM ('2027-10-01 00:00:00+08:00') TO ('2027-11-01 00:00:00+08:00');
CREATE TABLE "AnalyticsEvent_202711" PARTITION OF "AnalyticsEvent"
    FOR VALUES FROM ('2027-11-01 00:00:00+08:00') TO ('2027-12-01 00:00:00+08:00');
CREATE TABLE "AnalyticsEvent_202712" PARTITION OF "AnalyticsEvent"
    FOR VALUES FROM ('2027-12-01 00:00:00+08:00') TO ('2028-01-01 00:00:00+08:00');
CREATE TABLE "AnalyticsEvent_default" PARTITION OF "AnalyticsEvent" DEFAULT;

INSERT INTO "AnalyticsEvent" (
    "id", "event_id", "event_type", "work_id", "chapter_id",
    "reading_attempt_id", "reading_session_id", "received_at", "properties"
)
SELECT "id", "event_id", "event_type", "work_id", "chapter_id",
       "reading_attempt_id", "reading_session_id", "received_at", "properties"
FROM "AnalyticsEvent_old";

-- 将自增序列转归父表并确保不回退，随后删除旧表释放索引名再建主键与二级索引。
ALTER SEQUENCE "AnalyticsEvent_id_seq" OWNED BY "AnalyticsEvent"."id";
SELECT setval(
    '"AnalyticsEvent_id_seq"',
    GREATEST(
        (SELECT last_value FROM "AnalyticsEvent_id_seq"),
        COALESCE((SELECT max("id") FROM "AnalyticsEvent"), 1)
    ),
    (SELECT is_called FROM "AnalyticsEvent_id_seq")
        OR EXISTS (SELECT 1 FROM "AnalyticsEvent")
);

DROP TABLE "AnalyticsEvent_old";
ALTER TABLE "AnalyticsEvent" ADD CONSTRAINT "AnalyticsEvent_pkey" PRIMARY KEY ("id", "received_at");
CREATE INDEX "AnalyticsEvent_event_id_idx" ON "AnalyticsEvent"("event_id");
CREATE INDEX "AnalyticsEvent_reading_attempt_id_idx" ON "AnalyticsEvent"("reading_attempt_id");
CREATE INDEX "AnalyticsEvent_reading_session_id_idx" ON "AnalyticsEvent"("reading_session_id");
CREATE INDEX "AnalyticsEvent_received_at_idx" ON "AnalyticsEvent"("received_at");
CREATE INDEX "AnalyticsEvent_event_type_received_at_idx" ON "AnalyticsEvent"("event_type", "received_at");
CREATE INDEX "AnalyticsEvent_work_id_received_at_idx" ON "AnalyticsEvent"("work_id", "received_at");
CREATE INDEX "AnalyticsEvent_work_id_event_type_idx" ON "AnalyticsEvent"("work_id", "event_type");
CREATE INDEX "AnalyticsEvent_chapter_id_event_type_idx" ON "AnalyticsEvent"("chapter_id", "event_type");

ANALYZE "AnalyticsEvent";

COMMIT;
