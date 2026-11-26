import type { RateLimitSettings } from '#shared/dto/rate-limit';
import type { Prisma } from '~~/generated/prisma/client';

interface RateLimitRequest {
  scope: string;
  sourceKey: string;
  windowSeconds: number;
  maxRequests: number;
}

export const reserveRateLimit = async (
  request: RateLimitRequest,
  tx?: Prisma.TransactionClient,
): Promise<number | null> => {
  if (!tx) return useDB().$transaction((transaction) => reserveRateLimit(request, transaction));
  const { scope, sourceKey, windowSeconds, maxRequests } = request;
  // PostgreSQL 锁住同一计数行再判断是否还有额度，即使条件不满足也持锁到事务结束。
  const reserved = await tx.$queryRaw<Array<{ request_count: number }>>`
      INSERT INTO "RequestRateLimit" AS bucket (scope, source_key, request_count, expires_at)
      VALUES (${scope}, ${sourceKey}, 1, statement_timestamp() + make_interval(secs => ${windowSeconds}))
      ON CONFLICT (scope, source_key) DO UPDATE SET
        request_count = CASE WHEN bucket.expires_at <= statement_timestamp()
          THEN 1 ELSE bucket.request_count + 1 END,
        expires_at = CASE WHEN bucket.expires_at <= statement_timestamp()
          THEN EXCLUDED.expires_at ELSE bucket.expires_at END
      WHERE bucket.expires_at <= statement_timestamp() OR bucket.request_count < ${maxRequests}
      RETURNING request_count
    `;
  if (reserved.length > 0) return null;

  const [blocked] = await tx.$queryRaw<Array<{ seconds: number }>>`
      SELECT GREATEST(1, CEIL(EXTRACT(EPOCH FROM expires_at - clock_timestamp())))::int AS seconds
      FROM "RequestRateLimit"
      WHERE scope = ${scope} AND source_key = ${sourceKey}
    `;
  return blocked?.seconds ?? 1;
};

export const cleanExpiredRateLimits = async () =>
  useDB().$executeRaw`DELETE FROM "RequestRateLimit" WHERE expires_at <= now()`;

const overrideFields = { window_seconds: true, max_requests: true } as const;

const toSettings = (row: { window_seconds: number; max_requests: number }): RateLimitSettings => ({
  windowSeconds: row.window_seconds,
  maxRequests: row.max_requests,
});

export const findRateLimitOverride = async (scope: string, tx?: Prisma.TransactionClient) => {
  const row = await (tx ?? useDB()).rateLimitOverride.findUnique({
    where: { scope },
    select: overrideFields,
  });
  return row ? toSettings(row) : null;
};

export const listRateLimitOverrides = async () => {
  const rows = await useDB().rateLimitOverride.findMany({
    select: { scope: true, ...overrideFields },
  });
  return rows.map((row): [string, RateLimitSettings] => [row.scope, toSettings(row)]);
};

export const saveRateLimitOverride = async (scope: string, settings: RateLimitSettings | null) => {
  const db = useDB();
  if (!settings) {
    await db.rateLimitOverride.deleteMany({ where: { scope } });
    return;
  }
  const fields = { window_seconds: settings.windowSeconds, max_requests: settings.maxRequests };
  await db.rateLimitOverride.upsert({
    where: { scope },
    create: { scope, ...fields },
    update: fields,
  });
};
