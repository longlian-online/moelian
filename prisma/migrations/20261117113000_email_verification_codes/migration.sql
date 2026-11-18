CREATE TABLE "EmailVerificationCode" (
    "id" SERIAL NOT NULL,
    "email" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "code_hash" TEXT,
    "expires_at" TIMESTAMP(3),
    "last_sent_at" TIMESTAMP(3),
    "pending_token" TEXT,
    "pending_until" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "send_count" INTEGER NOT NULL DEFAULT 0,
    "window_start_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EmailVerificationCode_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EmailVerificationCode_email_purpose_key" ON "EmailVerificationCode"("email","purpose");
CREATE INDEX "EmailVerificationCode_expires_at_idx" ON "EmailVerificationCode"("expires_at");
