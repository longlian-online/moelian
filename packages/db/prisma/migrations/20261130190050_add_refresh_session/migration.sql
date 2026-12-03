-- CreateTable
CREATE TABLE "RefreshSession" (
    "id" UUID NOT NULL,
    "user_id" INTEGER NOT NULL,
    "family_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "revoked_at" TIMESTAMPTZ(3),
    "replaced_by_id" UUID,
    "user_agent" TEXT,
    "ip_address" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "RefreshSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RefreshSession_token_hash_key" ON "RefreshSession"("token_hash");

-- CreateIndex
CREATE INDEX "RefreshSession_user_id_revoked_at_idx" ON "RefreshSession"("user_id", "revoked_at");

-- CreateIndex
CREATE INDEX "RefreshSession_family_id_idx" ON "RefreshSession"("family_id");

-- CreateIndex
CREATE INDEX "RefreshSession_expires_at_idx" ON "RefreshSession"("expires_at");

-- AddForeignKey
ALTER TABLE "RefreshSession" ADD CONSTRAINT "RefreshSession_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
