export const RATE_LIMIT_CONFIG_KEY = 'security.dynamic_rate_limits' as const;

export const RATE_LIMIT_LOCAL_CACHE_TTL_MS = 5_000;
export const RATE_LIMIT_HOURLY_BUCKET_TTL_SECONDS = 7 * 24 * 60 * 60 + 3_600;
export const RATE_LIMIT_DAILY_DETAIL_TTL_SECONDS = 48 * 60 * 60;
export const RATE_LIMIT_TOP_IP_LIMIT = 10;
export const RATE_LIMIT_TOP_IP_FETCH_LIMIT = 20;
export const RATE_LIMIT_EVENING_START_HOUR = 19;
export const RATE_LIMIT_EVENING_END_HOUR = 23;
export const RATE_LIMIT_GLOBAL_RETRY_MIN_SECONDS = 15;
export const RATE_LIMIT_GLOBAL_RETRY_MAX_SECONDS = 300;
export const RATE_LIMIT_HISTORY_WINDOW_HOURS = 168;
export const RATE_LIMIT_RECENT_HOURS = 24;
export const RATE_LIMIT_RECENT_DAYS = 7;

export const METRIC_FIELD_ALLOWED = 'allowed' as const;
export const METRIC_FIELD_BLOCKED = 'blocked' as const;

export const buildHourlyMetricsKey = (
  prefix: string,
  ruleKey: string,
  hourBucket: string,
): string => `${prefix}:rl:m:{${ruleKey}}:hour:${hourBucket}`;

// 同一 ruleKey 的多键 PFCOUNT 共用 Hash Tag，确保 Redis Cluster 同槽计算。
export const buildBlockedHllKey = (prefix: string, ruleKey: string, hourBucket: string): string =>
  `${prefix}:rl:m:{${ruleKey}:blocked-hll}:${hourBucket}`;

export const buildTopBlockedZSetKey = (
  prefix: string,
  ruleKey: string,
  dayBucket: string,
): string => `${prefix}:rl:m:{${ruleKey}}:top-blocked:${dayBucket}`;

export const buildTopBlockedLastHitKey = (
  prefix: string,
  ruleKey: string,
  dayBucket: string,
): string => `${prefix}:rl:m:{${ruleKey}}:top-blocked-last:${dayBucket}`;

export const buildTopActiveZSetKey = (prefix: string, ruleKey: string, dayBucket: string): string =>
  `${prefix}:rl:m:{${ruleKey}}:top-active:${dayBucket}`;

export const buildTopActivePeakKey = (prefix: string, ruleKey: string, dayBucket: string): string =>
  `${prefix}:rl:m:{${ruleKey}}:top-active-peak:${dayBucket}`;
