BEGIN;
CREATE TYPE "VerificationSendStatus" AS ENUM ('PENDING', 'SENT', 'FAILED');
ALTER TABLE "UserEmailVerification" RENAME COLUMN "sent_at" TO "requested_at";
ALTER TABLE "UserEmailVerification"
  ADD COLUMN "sent_at" TIMESTAMPTZ(3),
  ADD COLUMN "delivery" TEXT,
  ADD COLUMN "send_status" "VerificationSendStatus" NOT NULL DEFAULT 'PENDING';

-- Old records have no confirmed delivery status. Allow immediate replacement.
UPDATE "UserEmailVerification" SET "send_status" = 'FAILED';
COMMIT;
