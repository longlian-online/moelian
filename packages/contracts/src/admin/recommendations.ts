import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import {
  ContentTypeSchema,
  createPaginatedSchema,
  createPaginationQuerySchema,
  IsoDateTimeSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  RECALL_SOURCES,
  RecallSourceSchema,
  RecommendationConfigSchema,
  RecommendationHotConfigSchema,
  RecommendationScopeSchema,
} from '../common/index.ts';
import type { RecallSource } from '../common/index.ts';
import { DOMAIN_ERRORS } from '../errors.ts';

export const RECOMMENDATION_CONFIG_NOTE_MAX_LENGTH = 200;

export const RECOMMENDATION_PREVIEW_SUBJECT_MODES = ['new_visitor', 'visitor_id'] as const;
export const RecommendationPreviewSubjectModeSchema = z.enum(RECOMMENDATION_PREVIEW_SUBJECT_MODES);
export type RecommendationPreviewSubjectMode = z.infer<
  typeof RecommendationPreviewSubjectModeSchema
>;

export const RECOMMENDATION_METRICS_RANGES = ['24h', '7d', '30d'] as const;
export const RecommendationMetricsRangeSchema = z.enum(RECOMMENDATION_METRICS_RANGES);
export type RecommendationMetricsRange = z.infer<typeof RecommendationMetricsRangeSchema>;

export const RECOMMENDATION_POSITION_BUCKETS = ['1-6', '7-12', '13-24', '25+'] as const;
export const RecommendationPositionBucketSchema = z.enum(RECOMMENDATION_POSITION_BUCKETS);
export type RecommendationPositionBucket = z.infer<typeof RecommendationPositionBucketSchema>;

export const RECOMMENDATION_DIAGNOSTIC_TONES = ['warning', 'success', 'info'] as const;
export const RecommendationDiagnosticToneSchema = z.enum(RECOMMENDATION_DIAGNOSTIC_TONES);
export type RecommendationDiagnosticTone = z.infer<typeof RecommendationDiagnosticToneSchema>;

export const AdminRecommendationMetricsQuerySchema = z.object({
  range: RecommendationMetricsRangeSchema.default('7d'),
  scope: RecommendationScopeSchema.default('ALL'),
});
export type AdminRecommendationMetricsQuery = z.infer<typeof AdminRecommendationMetricsQuerySchema>;

export const AdminRecommendationMetricsDeltasSchema = z.object({
  impressionsPct: z.number().nullable(),
  ctrDiff: z.number().nullable(),
  readRateDiff: z.number().nullable(),
  dismissRateDiff: z.number().nullable(),
});
export type AdminRecommendationMetricsDeltas = z.infer<
  typeof AdminRecommendationMetricsDeltasSchema
>;

export const AdminRecommendationMetricsSummarySchema = z.object({
  impressions: z.number().int().nonnegative(),
  clicks: z.number().int().nonnegative(),
  ctr: z.number().nullable(),
  chapterViews: z.number().int().nonnegative(),
  readRate: z.number().nullable(),
  chapterCompletions: z.number().int().nonnegative(),
  completeRate: z.number().nullable(),
  dismissCount: z.number().int().nonnegative(),
  dismissRate: z.number().nullable(),
  deltas: AdminRecommendationMetricsDeltasSchema,
});
export type AdminRecommendationMetricsSummary = z.infer<
  typeof AdminRecommendationMetricsSummarySchema
>;

export const AdminRecommendationChannelMetricsSchema = z.object({
  source: z.enum(['hot', 'latest']),
  configWeight: z.number().int().min(0).max(100),
  actualShare: z.number().nullable(),
  impressions: z.number().int().nonnegative(),
  clicks: z.number().int().nonnegative(),
  ctr: z.number().nullable(),
  chapterViews: z.number().int().nonnegative(),
  readRate: z.number().nullable(),
  chapterCompletions: z.number().int().nonnegative(),
  completeRate: z.number().nullable(),
});
export type AdminRecommendationChannelMetrics = z.infer<
  typeof AdminRecommendationChannelMetricsSchema
>;

export const AdminRecommendationTrendPointSchema = z.object({
  bucket: z.string(),
  label: z.string(),
  hotImpressions: z.number().int().nonnegative(),
  latestImpressions: z.number().int().nonnegative(),
  hotCtr: z.number().nullable(),
  latestCtr: z.number().nullable(),
  hotReadRate: z.number().nullable(),
  latestReadRate: z.number().nullable(),
});
export type AdminRecommendationTrendPoint = z.infer<typeof AdminRecommendationTrendPointSchema>;

export const AdminRecommendationVersionMarkerSchema = z.object({
  version: PositiveIntIdSchema,
  bucket: z.string(),
  createdAt: IsoDateTimeSchema,
  summary: z.string(),
  note: z.string(),
});
export type AdminRecommendationVersionMarker = z.infer<
  typeof AdminRecommendationVersionMarkerSchema
>;

export const AdminRecommendationPositionBucketItemSchema = z.object({
  bucketKey: RecommendationPositionBucketSchema,
  label: z.string(),
  clickShare: z.number().nullable(),
  hotCtr: z.number().nullable(),
  latestCtr: z.number().nullable(),
  hotImpressions: z.number().int().nonnegative(),
  latestImpressions: z.number().int().nonnegative(),
  totalClicks: z.number().int().nonnegative(),
});
export type AdminRecommendationPositionBucketItem = z.infer<
  typeof AdminRecommendationPositionBucketItemSchema
>;

export const AdminRecommendationDiagnosticSchema = z.object({
  tone: RecommendationDiagnosticToneSchema,
  message: z.string(),
});
export type AdminRecommendationDiagnostic = z.infer<typeof AdminRecommendationDiagnosticSchema>;

export const AdminRecommendationMetricsOutputSchema = z.object({
  range: RecommendationMetricsRangeSchema,
  scope: RecommendationScopeSchema,
  generatedAt: IsoDateTimeSchema,
  summary: AdminRecommendationMetricsSummarySchema,
  channels: z.array(AdminRecommendationChannelMetricsSchema),
  trend: z.array(AdminRecommendationTrendPointSchema),
  versionMarkers: z.array(AdminRecommendationVersionMarkerSchema),
  positions: z.array(AdminRecommendationPositionBucketItemSchema),
  diagnostics: z.array(AdminRecommendationDiagnosticSchema),
});
export type AdminRecommendationMetricsOutput = z.infer<
  typeof AdminRecommendationMetricsOutputSchema
>;

export const AdminRecommendationVersionParamsSchema = z.object({
  version: PositiveIntIdParamSchema,
});
export type AdminRecommendationVersionParams = z.infer<
  typeof AdminRecommendationVersionParamsSchema
>;

export const AdminRecommendationVersionsQuerySchema = createPaginationQuerySchema({
  defaultPage: 1,
  defaultLimit: 20,
  maxLimit: 50,
});
export type AdminRecommendationVersionsQuery = z.infer<
  typeof AdminRecommendationVersionsQuerySchema
>;

export const AdminRecommendationHeatMetaSchema = z.object({
  computedAt: IsoDateTimeSchema,
  configVersion: PositiveIntIdSchema.nullable(),
  windowDays: z.number().int().positive(),
  halfLifeDays: z.number().positive(),
  counts: z.object({
    all: z.number().int().nonnegative(),
    manga: z.number().int().nonnegative(),
    novel: z.number().int().nonnegative(),
  }),
});
export type AdminRecommendationHeatMeta = z.infer<typeof AdminRecommendationHeatMetaSchema>;

export const AdminRecommendationConfigStateSchema = z.object({
  activeVersion: PositiveIntIdSchema.nullable(),
  config: RecommendationConfigSchema,
  note: z.string(),
  operatorNickname: z.string().nullable(),
  updatedAt: IsoDateTimeSchema.nullable(),
  heatMeta: AdminRecommendationHeatMetaSchema.nullable(),
});
export type AdminRecommendationConfigState = z.infer<typeof AdminRecommendationConfigStateSchema>;

export const AdminRecommendationConfigUpdateBodySchema = z.strictObject({
  config: RecommendationConfigSchema,
  note: z
    .string()
    .trim()
    .max(
      RECOMMENDATION_CONFIG_NOTE_MAX_LENGTH,
      `备注最多 ${RECOMMENDATION_CONFIG_NOTE_MAX_LENGTH} 字`,
    )
    .default(''),
});
export type AdminRecommendationConfigUpdateBody = z.infer<
  typeof AdminRecommendationConfigUpdateBodySchema
>;

export const AdminRecommendationVersionItemSchema = z.object({
  version: PositiveIntIdSchema,
  isActive: z.boolean(),
  config: RecommendationConfigSchema,
  note: z.string(),
  operatorNickname: z.string().nullable(),
  createdAt: IsoDateTimeSchema,
});
export type AdminRecommendationVersionItem = z.infer<typeof AdminRecommendationVersionItemSchema>;

export const AdminRecommendationVersionsOutputSchema = createPaginatedSchema(
  AdminRecommendationVersionItemSchema,
);
export type AdminRecommendationVersionsOutput = z.infer<
  typeof AdminRecommendationVersionsOutputSchema
>;

export const AdminRecommendationPreviewWorkSchema = z.object({
  id: PositiveIntIdSchema,
  title: z.string(),
  author: z.string(),
  coverUrl: z.string().nullable(),
  contentType: ContentTypeSchema,
});
export type AdminRecommendationPreviewWork = z.infer<typeof AdminRecommendationPreviewWorkSchema>;

export const AdminRecommendationFeedPreviewBodySchema = z
  .strictObject({
    draftConfig: RecommendationConfigSchema,
    contentType: ContentTypeSchema.optional(),
    limit: z.number().int().min(1).max(50).default(20),
    subjectMode: RecommendationPreviewSubjectModeSchema.default('new_visitor'),
    visitorId: z.uuid().optional(),
  })
  .refine(({ subjectMode, visitorId }) => subjectMode !== 'visitor_id' || Boolean(visitorId), {
    message: '按指定访客预览时必须填写访客 UUID',
    path: ['visitorId'],
  });
export type AdminRecommendationFeedPreviewBody = z.infer<
  typeof AdminRecommendationFeedPreviewBodySchema
>;

export const AdminRecommendationFeedPreviewItemSchema = z.object({
  position: PositiveIntIdSchema,
  work: AdminRecommendationPreviewWorkSchema,
  recallSource: RecallSourceSchema,
  intendedSource: RecallSourceSchema,
  isFallback: z.boolean(),
  score: z.number().nullable(),
});
export type AdminRecommendationFeedPreviewItem = z.infer<
  typeof AdminRecommendationFeedPreviewItemSchema
>;

const nonNegativeIntField = z.number().int().nonnegative();

// Object.fromEntries 丢失静态键类型，按同源 RECALL_SOURCES 恢复精确计数结构。
export const RecommendationSourceCountsSchema = z.object(
  Object.fromEntries(RECALL_SOURCES.map((source) => [source, nonNegativeIntField])) as {
    readonly [K in RecallSource]: typeof nonNegativeIntField;
  },
);

export const AdminRecommendationFeedPreviewRunSchema = z.object({
  items: z.array(AdminRecommendationFeedPreviewItemSchema),
  sourceCounts: RecommendationSourceCountsSchema,
  fallbackCount: nonNegativeIntField,
});
export type AdminRecommendationFeedPreviewRun = z.infer<
  typeof AdminRecommendationFeedPreviewRunSchema
>;

export const AdminRecommendationFeedPreviewOutputSchema = z.object({
  live: AdminRecommendationFeedPreviewRunSchema,
  draft: AdminRecommendationFeedPreviewRunSchema,
});
export type AdminRecommendationFeedPreviewOutput = z.infer<
  typeof AdminRecommendationFeedPreviewOutputSchema
>;

export const AdminRecommendationHotPreviewBodySchema = z.strictObject({
  draftHotConfig: RecommendationHotConfigSchema,
  contentType: ContentTypeSchema.optional(),
  limit: z.number().int().min(1).max(100).default(50),
});
export type AdminRecommendationHotPreviewBody = z.infer<
  typeof AdminRecommendationHotPreviewBodySchema
>;

export const AdminRecommendationHotPreviewItemSchema = z.object({
  draftRank: PositiveIntIdSchema,
  liveRank: PositiveIntIdSchema.nullable(),
  rankDelta: z.number().int().nullable(),
  draftScore: z.number().nonnegative(),
  liveScore: z.number().nonnegative().nullable(),
  work: AdminRecommendationPreviewWorkSchema,
});
export type AdminRecommendationHotPreviewItem = z.infer<
  typeof AdminRecommendationHotPreviewItemSchema
>;

export const AdminRecommendationHotPreviewOutputSchema = z.object({
  computedAt: IsoDateTimeSchema,
  items: z.array(AdminRecommendationHotPreviewItemSchema),
});
export type AdminRecommendationHotPreviewOutput = z.infer<
  typeof AdminRecommendationHotPreviewOutputSchema
>;

const getConfig = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/recommendations/config',
      inputStructure: 'detailed',
      summary: '获取当前生效的推荐算法配置与热度榜状态',
      tags: ['Admin / Recommendations'],
    }),
  )
  .output(AdminRecommendationConfigStateSchema);

const updateConfig = adminBase
  .meta(
    openapi({
      method: 'PUT',
      path: '/admin/recommendations/config',
      inputStructure: 'detailed',
      summary: '发布新版本推荐算法配置并刷新缓存',
      tags: ['Admin / Recommendations'],
    }),
    bodyLimit({ maxBytes: 32 * 1024 }),
  )
  .errors({
    CONFIG_VERSION_CONFLICT: DOMAIN_ERRORS.CONFIG_VERSION_CONFLICT,
  })
  .input(
    z.object({
      body: AdminRecommendationConfigUpdateBodySchema,
    }),
  )
  .output(AdminRecommendationConfigStateSchema);

const listVersions = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/recommendations/versions',
      inputStructure: 'detailed',
      summary: '分页查询推荐配置版本历史快照',
      tags: ['Admin / Recommendations'],
    }),
  )
  .input(
    z.object({
      query: AdminRecommendationVersionsQuerySchema,
    }),
  )
  .output(AdminRecommendationVersionsOutputSchema);

const rollbackVersion = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/recommendations/versions/{version}/rollback',
      inputStructure: 'detailed',
      summary: '一键回滚至指定版本的推荐算法配置',
      tags: ['Admin / Recommendations'],
    }),
  )
  .errors({
    CONFIG_VERSION_CONFLICT: DOMAIN_ERRORS.CONFIG_VERSION_CONFLICT,
  })
  .input(
    z.object({
      params: AdminRecommendationVersionParamsSchema,
    }),
  )
  .output(AdminRecommendationConfigStateSchema);

const previewFeed = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/recommendations/preview/feed',
      inputStructure: 'detailed',
      summary: '只读沙盒对比预览线上配置与草稿配置的推荐流',
      tags: ['Admin / Recommendations'],
    }),
    bodyLimit({ maxBytes: 32 * 1024 }),
  )
  .input(
    z.object({
      body: AdminRecommendationFeedPreviewBodySchema,
    }),
  )
  .output(AdminRecommendationFeedPreviewOutputSchema);

const previewHot = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/recommendations/preview/hot',
      inputStructure: 'detailed',
      summary: '按草稿热度参数只读试算并对比热度榜排名变化',
      tags: ['Admin / Recommendations'],
    }),
    bodyLimit({ maxBytes: 32 * 1024 }),
  )
  .input(
    z.object({
      body: AdminRecommendationHotPreviewBodySchema,
    }),
  )
  .output(AdminRecommendationHotPreviewOutputSchema);

const getMetrics = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/recommendations/metrics',
      inputStructure: 'detailed',
      summary: '查询双路推荐效果复盘指标、分日趋势、版本变更标记与顺位衰减分布',
      tags: ['Admin / Recommendations'],
    }),
  )
  .input(
    z.object({
      query: AdminRecommendationMetricsQuerySchema,
    }),
  )
  .output(AdminRecommendationMetricsOutputSchema);

export const adminRecommendationsContract = {
  getConfig,
  updateConfig,
  listVersions,
  rollbackVersion,
  previewFeed,
  previewHot,
  getMetrics,
};
