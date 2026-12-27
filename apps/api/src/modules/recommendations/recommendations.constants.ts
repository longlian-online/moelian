import type {
  ContentType,
  RecallSource,
  RecommendationConfig,
  RecommendationScope,
} from '@moelian/contracts/common';

/** 多路召回通道数组的 NestJS 依赖注入令牌，后续接入新通道只需在此追加注册。 */
export const RECALL_CHANNELS_TOKEN = Symbol('RECALL_CHANNELS_TOKEN');
export const RECOMMENDATION_CONFIG_KEY = 'recommendation.config';

export const RECOMMENDATION_CACHE_TTL = {
  hotLeaderboardSec: 48 * 60 * 60,
  latestCursorSec: 90 * 24 * 60 * 60,
  exclusionCacheSec: 7 * 24 * 60 * 60,
} as const;

/** 在线召回硬上限：控制 Redis 热榜拉取条数与最新路单次请求的 DB 翻页轮数及单批行数。 */
export const RECOMMENDATION_LIMITS = {
  maxHotPoolFetch: 200,
  maxLatestScanRounds: 3,
  maxLatestBatchSize: 100,
} as const;

// Redis Set 无法保存空集合，写入空集哨兵占位以区分「缓存未命中」与「真源为空」，防缓存穿透。
export const EXCLUSION_EMPTY_SENTINEL = '__empty__';

/** 统一读者主体标识：登录读者（`u:<userId>`）与匿名访客（`a:<uuid>`）共享同一套状态与排除集存储结构。 */
export interface RecommendationSubject {
  readonly kind: 'user' | 'anon';
  readonly id: string;
  readonly key: string;
}

/** 最新路双指针状态：head 记录已浏览最大作品 ID，tail 记录已向后翻到的最小作品 ID。 */
export interface LatestCursorState {
  head: number;
  tail: number;
  updatedAt: string;
}

/** 单条召回候选；reasonTags 预留给未来兴趣路透传命中标签。 */
export interface RecallCandidate {
  workId: number;
  source: RecallSource;
  score?: number;
  reasonTags?: Array<number>;
}

/** 混排后的单个展示槽位：同时保留原定通道 intendedSource 与实际来源 recallSource 以便归因与预览诊断。 */
export interface MixSlotResult {
  position: number;
  workId: number;
  recallSource: RecallSource;
  intendedSource: RecallSource;
  isFallback: boolean;
  score: number | null;
}

/** 单次推荐请求上下文：exclusions 全通道生效，shortTermDedup 仅非兜底通道读取（防止最新路回卷被拦空）。 */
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

/** 标记最新路候选来自双指针窗口的哪一段，供 commitState 精确区分推进 head 还是 tail。 */
export type LatestSegment = 'init' | 'new' | 'old' | 'wrap';

/** 最新路单次召回的私有扫描上下文，在 recall / recallFallback / commitState 之间传递。 */
export interface LatestScanMeta {
  readonly kind: 'latest';
  mode: 'init' | 'window';
  previousCursor: LatestCursorState | null;
  segmentsByWorkId: Record<number, LatestSegment>;
  exhaustedNewMaxId: number | null;
  wrappedToHead: boolean;
  lastDescScannedId: number | null;
}

/** 召回通道私有上下文联合类型（后续新通道如需跨阶段透传状态，按 kind 追加分支即可）。 */
export type RecallChannelMeta = LatestScanMeta;

/** 单路召回返回结果；meta 用于承载通道私有上下文，供兜底补拉与状态提交阶段复用。 */
export interface RecallChannelResult {
  source: RecallSource;
  candidates: Array<RecallCandidate>;
  meta?: RecallChannelMeta;
}

/** 可插拔召回通道契约：isFallback 声明全局兜底通道，commitState 仅在非 dryRun 下按实际下发推进状态。 */
export interface RecallChannel {
  readonly source: RecallSource;
  readonly isFallback: boolean;
  readonly usesShortTermDedup: boolean;
  recall(ctx: RecallContext, targetCount: number): Promise<RecallChannelResult>;
  recallFallback?(
    ctx: RecallContext,
    neededCount: number,
    alreadySelectedIds: ReadonlySet<number>,
    previousMeta?: RecallChannelMeta,
  ): Promise<RecallChannelResult>;
  commitState?(
    ctx: RecallContext,
    consumedItems: Array<MixSlotResult>,
    meta?: RecallChannelMeta,
  ): Promise<void>;
}

/** 将可选作品类型归一化为分区键（ALL / MANGA / NOVEL），隔离各分区游标与热榜。 */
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

export const createUserSubject = (userId: number): RecommendationSubject => ({
  kind: 'user',
  id: String(userId),
  key: `u:${userId}`,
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
