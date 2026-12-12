BEGIN;

ALTER TABLE "Reader" RENAME TO "User";
ALTER SEQUENCE "Reader_id_seq" RENAME TO "User_id_seq";
ALTER TABLE "User" RENAME CONSTRAINT "Reader_pkey" TO "User_pkey";
ALTER TABLE "User" RENAME CONSTRAINT "Reader_username_normalized" TO "User_username_normalized";
ALTER TABLE "User" RENAME CONSTRAINT "Reader_email_normalized" TO "User_email_normalized";
ALTER INDEX "Reader_username_key" RENAME TO "User_username_key";
ALTER INDEX "Reader_email_key" RENAME TO "User_email_key";

ALTER TABLE "ReaderSession" RENAME TO "UserSession";
ALTER TABLE "UserSession" RENAME COLUMN "reader_id" TO "user_id";
ALTER TABLE "UserSession" RENAME CONSTRAINT "ReaderSession_pkey" TO "UserSession_pkey";
ALTER TABLE "UserSession" RENAME CONSTRAINT "ReaderSession_reader_id_fkey" TO "UserSession_user_id_fkey";
ALTER INDEX "ReaderSession_token_hash_key" RENAME TO "UserSession_token_hash_key";
ALTER INDEX "ReaderSession_reader_id_revoked_at_idx" RENAME TO "UserSession_user_id_revoked_at_idx";
ALTER INDEX "ReaderSession_expires_at_idx" RENAME TO "UserSession_expires_at_idx";

ALTER TABLE "ReaderEmailVerification" RENAME TO "UserEmailVerification";
ALTER TABLE "UserEmailVerification" RENAME CONSTRAINT "ReaderEmailVerification_pkey" TO "UserEmailVerification_pkey";
ALTER TABLE "UserEmailVerification" RENAME CONSTRAINT "ReaderEmailVerification_attempts_nonnegative" TO "UserEmailVerification_attempts_nonnegative";
ALTER INDEX "ReaderEmailVerification_id_key" RENAME TO "UserEmailVerification_id_key";
ALTER INDEX "ReaderEmailVerification_expires_at_idx" RENAME TO "UserEmailVerification_expires_at_idx";

COMMIT;
