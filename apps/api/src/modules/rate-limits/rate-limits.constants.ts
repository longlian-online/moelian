export const RATE_LIMIT_CONFIG_KEY = 'security.public_rate_limit' as const;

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

export const METRIC_FIELD_CHAPTER_TOTAL = 'chapter_total' as const;
export const METRIC_FIELD_CHAPTER_429 = 'chapter_429' as const;
export const METRIC_FIELD_WORK_DETAIL_429 = 'work_detail_429' as const;

export const buildHourlyMetricsKey = (prefix: string, hourBucket: string): string =>
  `${prefix}:rate-limit:hour:${hourBucket}`;

// 多键 PFCOUNT 统一 Hash Tag，确保 Redis Cluster 同槽计算。
export const buildBlockedHllKey = (prefix: string, hourBucket: string): string =>
  `${prefix}:rate-limit:{blocked-hll}:${hourBucket}`;

export const buildTopBlockedZSetKey = (prefix: string, dayBucket: string): string =>
  `${prefix}:rate-limit:top-blocked:${dayBucket}`;

export const buildTopBlockedLastHitKey = (prefix: string, dayBucket: string): string =>
  `${prefix}:rate-limit:top-blocked-last:${dayBucket}`;

export const buildTopChapterZSetKey = (prefix: string, dayBucket: string): string =>
  `${prefix}:rate-limit:top-chapter:${dayBucket}`;

export const buildTopChapterPeakKey = (prefix: string, dayBucket: string): string =>
  `${prefix}:rate-limit:top-chapter-peak:${dayBucket}`;
