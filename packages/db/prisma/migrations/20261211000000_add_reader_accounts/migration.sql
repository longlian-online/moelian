CREATE TABLE "User" (
    "id" SERIAL NOT NULL,
    "username" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "status" "AccountStatus" NOT NULL DEFAULT 'Active',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "User_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "User_username_normalized" CHECK ("username" = LOWER("username")),
    CONSTRAINT "User_email_normalized" CHECK ("email" = LOWER("email"))
);

CREATE UNIQUE INDEX "User_username_key" ON "User"("username");
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

CREATE TABLE "UserSession" (
    "id" UUID NOT NULL,
    "user_id" INTEGER NOT NULL,
    "token_hash" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    CONSTRAINT "UserSession_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "UserSession_user_id_fkey" FOREIGN KEY ("user_id")
        REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "UserSession_token_hash_key" ON "UserSession"("token_hash");
CREATE INDEX "UserSession_user_id_revoked_at_idx" ON "UserSession"("user_id", "revoked_at");
CREATE INDEX "UserSession_expires_at_idx" ON "UserSession"("expires_at");

CREATE TABLE "UserEmailVerification" (
    "email" TEXT NOT NULL,
    "id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "sent_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "UserEmailVerification_pkey" PRIMARY KEY ("email"),
    CONSTRAINT "UserEmailVerification_attempts_nonnegative" CHECK ("attempts" >= 0)
);

CREATE UNIQUE INDEX "UserEmailVerification_id_key" ON "UserEmailVerification"("id");
CREATE INDEX "UserEmailVerification_expires_at_idx" ON "UserEmailVerification"("expires_at");
