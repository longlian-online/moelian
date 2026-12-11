CREATE TABLE "Reader" (
    "id" SERIAL NOT NULL,
    "username" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "status" "AccountStatus" NOT NULL DEFAULT 'Active',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "Reader_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "Reader_username_normalized" CHECK ("username" = LOWER("username")),
    CONSTRAINT "Reader_email_normalized" CHECK ("email" = LOWER("email"))
);

CREATE UNIQUE INDEX "Reader_username_key" ON "Reader"("username");
CREATE UNIQUE INDEX "Reader_email_key" ON "Reader"("email");

CREATE TABLE "ReaderSession" (
    "id" UUID NOT NULL,
    "reader_id" INTEGER NOT NULL,
    "token_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    CONSTRAINT "ReaderSession_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ReaderSession_reader_id_fkey" FOREIGN KEY ("reader_id")
        REFERENCES "Reader"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "ReaderSession_token_hash_key" ON "ReaderSession"("token_hash");
CREATE INDEX "ReaderSession_reader_id_revoked_at_idx" ON "ReaderSession"("reader_id", "revoked_at");
CREATE INDEX "ReaderSession_expires_at_idx" ON "ReaderSession"("expires_at");

CREATE TABLE "ReaderEmailVerification" (
    "email" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sent_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "ReaderEmailVerification_pkey" PRIMARY KEY ("email"),
    CONSTRAINT "ReaderEmailVerification_attempts_nonnegative" CHECK ("attempts" >= 0)
);

CREATE UNIQUE INDEX "ReaderEmailVerification_id_key" ON "ReaderEmailVerification"("id");
CREATE INDEX "ReaderEmailVerification_expires_at_idx" ON "ReaderEmailVerification"("expires_at");
