import type {
  ContentType,
  RecallSource,
  RecommendationConfig,
  RecommendationScope,
} from '@moelian/contracts/common';

export const RECALL_CHANNELS_TOKEN = Symbol('RECALL_CHANNELS_TOKEN');
export const RECOMMENDATION_CONFIG_KEY = 'recommendation.config';

export const RECOMMENDATION_CACHE_TTL = {
  hotLeaderboardSec: 48 * 60 * 60,
  latestCursorSec: 90 * 24 * 60 * 60,
  exclusionCacheSec: 7 * 24 * 60 * 60,
} as const;

export const RECOMMENDATION_LIMITS = {
  maxHotPoolFetch: 200,
  maxLatestScanRounds: 3,
  maxLatestBatchSize: 100,
} as const;

// Redis Set 无法保存空集合，写入空集哨兵占位以区分「缓存未命中」与「真源为空」，防缓存穿透。
export const EXCLUSION_EMPTY_SENTINEL = '__empty__';

export interface RecommendationSubject {
  readonly kind: 'user' | 'anon';
  readonly id: string;
  readonly key: string;
}

export interface LatestCursorState {
  head: number;
  tail: number;
  updatedAt: string;
}

export interface RecallCandidate {
  workId: number;
  source: RecallSource;
  score?: number;
  reasonTags?: Array<number>;
}

export interface MixSlotResult {
  position: number;
  workId: number;
  recallSource: RecallSource;
  intendedSource: RecallSource;
  isFallback: boolean;
  score: number | null;
}

export interface RecallContext {
  config: RecommendationConfig;
  scope: RecommendationScope;
  contentType?: ContentType;
  subject: RecommendationSubject | null;
  limit: number;
  dryRun: boolean;
  exclusions: ReadonlySet<number>;
  shortTermDedup: ReadonlySet<number>;
}

export interface RecallChannelResult {
  source: RecallSource;
  candidates: Array<RecallCandidate>;
  meta?: Record<string, unknown>;
}

export interface RecallChannel {
  readonly source: RecallSource;
  readonly isFallback: boolean;
  readonly usesShortTermDedup: boolean;
  recall(ctx: RecallContext, targetCount: number): Promise<RecallChannelResult>;
  recallFallback?(
    ctx: RecallContext,
    neededCount: number,
    alreadySelectedIds: ReadonlySet<number>,
    previousMeta?: Record<string, unknown>,
  ): Promise<RecallChannelResult>;
  commitState?(
    ctx: RecallContext,
    consumedItems: Array<MixSlotResult>,
    meta?: Record<string, unknown>,
  ): Promise<void>;
}

export const resolveRecommendationScope = (contentType?: ContentType): RecommendationScope => {
  if (contentType === 'Manga') return 'MANGA';
  if (contentType === 'Novel') return 'NOVEL';
  return 'ALL';
};

const scopeToKeyPart = (scope: RecommendationScope): string => scope.toLowerCase();

export const createAnonSubject = (visitorId: string): RecommendationSubject => ({
  kind: 'anon',
  id: visitorId,
  key: `a:${visitorId}`,
});

export const buildRecHotKey = (prefix: string, scope: RecommendationScope): string =>
  `${prefix}:rec:hot:${scopeToKeyPart(scope)}`;

export const buildRecHotTmpKey = (
  prefix: string,
  scope: RecommendationScope,
  runToken: string,
): string => `${prefix}:rec:hot:${scopeToKeyPart(scope)}:tmp:${runToken}`;

export const buildRecHotMetaKey = (prefix: string): string => `${prefix}:rec:hot:meta`;

export const buildRecCursorKey = (
  prefix: string,
  subjectKey: string,
  scope: RecommendationScope,
): string => `${prefix}:rec:cursor:${subjectKey}:${scopeToKeyPart(scope)}`;

export const buildRecShortDedupKey = (
  prefix: string,
  subjectKey: string,
  scope: RecommendationScope,
): string => `${prefix}:rec:short:${subjectKey}:${scopeToKeyPart(scope)}`;

export const buildRecExclusionKey = (prefix: string, subjectKey: string): string =>
  `${prefix}:rec:excl:${subjectKey}`;
