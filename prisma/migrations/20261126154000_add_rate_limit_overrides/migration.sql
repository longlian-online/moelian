CREATE TABLE "RateLimitOverride" (
    "scope" TEXT NOT NULL,
    "window_seconds" INTEGER NOT NULL CHECK ("window_seconds" > 0),
    "max_requests" INTEGER NOT NULL CHECK ("max_requests" > 0),

    CONSTRAINT "RateLimitOverride_pkey" PRIMARY KEY ("scope")
);
