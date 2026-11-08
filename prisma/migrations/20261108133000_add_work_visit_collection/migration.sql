CREATE TABLE "WorkVisitReceipt" (
    "visit_id" UUID NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WorkVisitReceipt_pkey" PRIMARY KEY ("visit_id")
);

CREATE INDEX "WorkVisitReceipt_received_at_idx" ON "WorkVisitReceipt"("received_at");

CREATE TABLE "WorkVisitDaily" (
    "work_id" INTEGER NOT NULL,
    "day" DATE NOT NULL,
    "detail_count" BIGINT NOT NULL DEFAULT 0,
    "chapter_count" BIGINT NOT NULL DEFAULT 0,
    CONSTRAINT "WorkVisitDaily_pkey" PRIMARY KEY ("work_id", "day"),
    CONSTRAINT "WorkVisitDaily_work_id_fkey" FOREIGN KEY ("work_id") REFERENCES "Work"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
