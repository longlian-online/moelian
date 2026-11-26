CREATE TABLE "Feedback" (
    "id" SERIAL NOT NULL,
    "content" TEXT NOT NULL,
    "contact" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Feedback_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "Feedback_created_at_id_idx" ON "Feedback"("created_at", "id");

CREATE TABLE "RequestRateLimit" (
    "scope" TEXT NOT NULL,
    "source_key" TEXT NOT NULL,
    "request_count" INTEGER NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "RequestRateLimit_pkey" PRIMARY KEY ("scope", "source_key")
);

CREATE INDEX "RequestRateLimit_expires_at_idx" ON "RequestRateLimit"("expires_at");
