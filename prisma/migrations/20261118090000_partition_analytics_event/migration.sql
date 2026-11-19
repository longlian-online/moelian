BEGIN;

-- 搬迁期间阻塞事件读写，避免切换时遗漏并发写入；失败时整笔回滚。
LOCK TABLE "AnalyticsEvent" IN ACCESS EXCLUSIVE MODE;
ALTER TABLE "AnalyticsEvent" RENAME TO "AnalyticsEvent_unpartitioned";

CREATE TABLE "AnalyticsEvent" (
    LIKE "AnalyticsEvent_unpartitioned" INCLUDING DEFAULTS INCLUDING CONSTRAINTS
) PARTITION BY RANGE ("received_at");

DO $$
DECLARE
    month_start timestamp;
    month_end timestamp;
BEGIN
    SELECT LEAST(
        COALESCE(date_trunc('month', min("received_at") AT TIME ZONE 'Asia/Shanghai'),
                 timestamp '2026-11-01'),
        timestamp '2026-11-01'
    ) INTO month_start FROM "AnalyticsEvent_unpartitioned";

    WHILE month_start < timestamp '2028-01-01' LOOP
        month_end := month_start + interval '1 month';
        EXECUTE format(
            'CREATE TABLE %I PARTITION OF "AnalyticsEvent" FOR VALUES FROM (%L) TO (%L)',
            'AnalyticsEvent_' || to_char(month_start, 'YYYYMM'),
            month_start AT TIME ZONE 'Asia/Shanghai',
            month_end AT TIME ZONE 'Asia/Shanghai'
        );
        month_start := month_end;
    END LOOP;
END $$;

INSERT INTO "AnalyticsEvent" (
    "id", "event_id", "event_type", "work_id", "chapter_id",
    "reading_attempt_id", "reading_session_id", "received_at", "properties"
)
SELECT "id", "event_id", "event_type", "work_id", "chapter_id",
       "reading_attempt_id", "reading_session_id", "received_at", "properties"
FROM "AnalyticsEvent_unpartitioned";

-- 复用原序列，并将所有权转给父表，避免删除旧表时连带删除序列。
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

-- 释放旧索引名称，再为父表和各月分区建立同名索引。
DROP TABLE "AnalyticsEvent_unpartitioned";
ALTER TABLE "AnalyticsEvent" ADD CONSTRAINT "AnalyticsEvent_pkey" PRIMARY KEY ("id", "received_at");
CREATE INDEX "AnalyticsEvent_event_id_idx" ON "AnalyticsEvent"("event_id");
CREATE INDEX "AnalyticsEvent_reading_attempt_id_idx" ON "AnalyticsEvent"("reading_attempt_id");
CREATE INDEX "AnalyticsEvent_reading_session_id_idx" ON "AnalyticsEvent"("reading_session_id");
CREATE INDEX "AnalyticsEvent_received_at_idx" ON "AnalyticsEvent"("received_at");
CREATE INDEX "AnalyticsEvent_event_type_received_at_idx" ON "AnalyticsEvent"("event_type", "received_at");
CREATE INDEX "AnalyticsEvent_work_id_received_at_idx" ON "AnalyticsEvent"("work_id", "received_at");
CREATE INDEX "AnalyticsEvent_work_id_event_type_idx" ON "AnalyticsEvent"("work_id", "event_type");
CREATE INDEX "AnalyticsEvent_chapter_id_event_type_idx" ON "AnalyticsEvent"("chapter_id", "event_type");

COMMIT;
