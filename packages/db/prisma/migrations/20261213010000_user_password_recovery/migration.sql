BEGIN;
CREATE TYPE "VerificationPurpose" AS ENUM ('REGISTER', 'RESET_PASSWORD');
ALTER TYPE "VerificationSendStatus" ADD VALUE 'SKIPPED';
ALTER TABLE "UserEmailVerification"
  ADD COLUMN "purpose" "VerificationPurpose" NOT NULL DEFAULT 'REGISTER',
  DROP CONSTRAINT "UserEmailVerification_pkey",
  ADD CONSTRAINT "UserEmailVerification_pkey" PRIMARY KEY ("email", "purpose");
COMMIT;
