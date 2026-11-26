CREATE TABLE "IdempotentWrite" (
    "scope" TEXT NOT NULL,
    "request_id" UUID NOT NULL,
    "fingerprint" TEXT NOT NULL,

    CONSTRAINT "IdempotentWrite_pkey" PRIMARY KEY ("scope", "request_id")
);
