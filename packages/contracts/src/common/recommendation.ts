import { z } from 'zod';

import { PositiveIntIdSchema } from './primitives.ts';

export const RECALL_SOURCES = ['latest', 'hot', 'interest'] as const;
export const RecallSourceSchema = z.enum(RECALL_SOURCES);
export type RecallSource = z.infer<typeof RecallSourceSchema>;

export const ACTIVE_RECALL_SOURCES = ['latest', 'hot'] as const;
export const ActiveRecallSourceSchema = z.enum(ACTIVE_RECALL_SOURCES);
export type ActiveRecallSource = z.infer<typeof ActiveRecallSourceSchema>;

export const RECOMMENDATION_SCOPES = ['ALL', 'MANGA', 'NOVEL'] as const;
export const RecommendationScopeSchema = z.enum(RECOMMENDATION_SCOPES);
export type RecommendationScope = z.infer<typeof RecommendationScopeSchema>;

export const RECOMMENDATION_HEAT_REFRESH_JOB = 'recommendation.heat_refresh';
export const RECOMMENDATION_METRICS_REFRESH_JOB = 'recommendation.metrics_refresh';

export const RECOMMENDATION_CONFIG_BOUNDS = {
  channelWeight: { min: 0, max: 100, total: 100 },
  backlogResetThreshold: { min: 10, max: 5000 },
  candidateMultiplier: { min: 1, max: 10 },
  shortTermDedupTtlSec: { min: 60, max: 604_800 },
  hotWindowDays: { min: 1, max: 90 },
  hotHalfLifeDays: { min: 0.5, max: 30 },
  hotMaxRankSize: { min: 50, max: 2000 },
  hotBehaviorWeight: { min: 0, max: 100 },
} as const;

export const RecommendationAttributionSchema = z.strictObject({
  requestId: z.uuid(),
  recallSource: RecallSourceSchema,
  position: PositiveIntIdSchema,
});
export type RecommendationAttribution = z.infer<typeof RecommendationAttributionSchema>;

const hotBehaviorWeightField = z
  .number()
  .min(RECOMMENDATION_CONFIG_BOUNDS.hotBehaviorWeight.min, '权重不能小于 0')
  .max(RECOMMENDATION_CONFIG_BOUNDS.hotBehaviorWeight.max, '权重不能大于 100');

export const RecommendationHotWeightsSchema = z.strictObject({
  detailView: hotBehaviorWeightField,
  chapterView: hotBehaviorWeightField,
  chapterCompletion: hotBehaviorWeightField,
  favorite: hotBehaviorWeightField,
});
export type RecommendationHotWeights = z.infer<typeof RecommendationHotWeightsSchema>;

export const RecommendationHotConfigSchema = z.strictObject({
  windowDays: z
    .number()
    .int('统计窗口必须为整数')
    .min(RECOMMENDATION_CONFIG_BOUNDS.hotWindowDays.min, '最少 1 天')
    .max(RECOMMENDATION_CONFIG_BOUNDS.hotWindowDays.max, '最多 90 天'),
  halfLifeDays: z
    .number()
    .min(RECOMMENDATION_CONFIG_BOUNDS.hotHalfLifeDays.min, '半衰期最少 0.5 天')
    .max(RECOMMENDATION_CONFIG_BOUNDS.hotHalfLifeDays.max, '半衰期最多 30 天'),
  weights: RecommendationHotWeightsSchema,
  maxRankSize: z
    .number()
    .int('榜单上限必须为整数')
    .min(RECOMMENDATION_CONFIG_BOUNDS.hotMaxRankSize.min, '最少 50 部')
    .max(RECOMMENDATION_CONFIG_BOUNDS.hotMaxRankSize.max, '最多 2000 部'),
});
export type RecommendationHotConfig = z.infer<typeof RecommendationHotConfigSchema>;

const channelWeightField = z
  .number()
  .int('占比必须为整数')
  .min(RECOMMENDATION_CONFIG_BOUNDS.channelWeight.min, '占比不能小于 0')
  .max(RECOMMENDATION_CONFIG_BOUNDS.channelWeight.max, '占比不能大于 100');

export const RecommendationWeightsSchema = z
  .strictObject({
    latest: channelWeightField,
    hot: channelWeightField,
  })
  .refine(({ latest, hot }) => latest + hot === RECOMMENDATION_CONFIG_BOUNDS.channelWeight.total, {
    message: '最新路与热度路占比之和必须为 100%',
    path: ['hot'],
  });
export type RecommendationWeights = z.infer<typeof RecommendationWeightsSchema>;

export const RecommendationLatestConfigSchema = z.strictObject({
  backlogResetThreshold: z
    .number()
    .int('积压重置阈值必须为整数')
    .min(RECOMMENDATION_CONFIG_BOUNDS.backlogResetThreshold.min, '阈值最少 10 部')
    .max(RECOMMENDATION_CONFIG_BOUNDS.backlogResetThreshold.max, '阈值最多 5000 部'),
});
export type RecommendationLatestConfig = z.infer<typeof RecommendationLatestConfigSchema>;

export const RecommendationRecallConfigSchema = z.strictObject({
  candidateMultiplier: z
    .number()
    .int('放大倍数必须为整数')
    .min(RECOMMENDATION_CONFIG_BOUNDS.candidateMultiplier.min, '放大倍数最少为 1')
    .max(RECOMMENDATION_CONFIG_BOUNDS.candidateMultiplier.max, '放大倍数最多为 10'),
  shortTermDedupTtlSec: z
    .number()
    .int('去重时长必须为整数')
    .min(RECOMMENDATION_CONFIG_BOUNDS.shortTermDedupTtlSec.min, '去重时长最少 60 秒')
    .max(RECOMMENDATION_CONFIG_BOUNDS.shortTermDedupTtlSec.max, '去重时长最多 7 天'),
});
export type RecommendationRecallConfig = z.infer<typeof RecommendationRecallConfigSchema>;

export const RecommendationConfigSchema = z.strictObject({
  schemaVersion: z.literal(1),
  weights: RecommendationWeightsSchema,
  latest: RecommendationLatestConfigSchema,
  hot: RecommendationHotConfigSchema,
  recall: RecommendationRecallConfigSchema,
});
export type RecommendationConfig = z.infer<typeof RecommendationConfigSchema>;

export const DEFAULT_RECOMMENDATION_CONFIG: RecommendationConfig = {
  schemaVersion: 1,
  weights: {
    latest: 60,
    hot: 40,
  },
  latest: {
    backlogResetThreshold: 200,
  },
  hot: {
    windowDays: 7,
    halfLifeDays: 3,
    weights: {
      detailView: 1,
      chapterView: 3,
      chapterCompletion: 10,
      favorite: 8,
    },
    maxRankSize: 500,
  },
  recall: {
    candidateMultiplier: 3,
    shortTermDedupTtlSec: 21_600,
  },
};
