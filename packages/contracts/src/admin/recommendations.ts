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
  RecallSourceSchema,
  RecommendationConfigSchema,
  RecommendationHotConfigSchema,
} from '../common/index.ts';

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
  note: z.string().trim().max(200, '备注最多 200 字').default(''),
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
    subjectMode: z.enum(['new_visitor', 'visitor_id']).default('new_visitor'),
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

export const AdminRecommendationFeedPreviewRunSchema = z.object({
  items: z.array(AdminRecommendationFeedPreviewItemSchema),
  sourceCounts: z.object({
    latest: z.number().int().nonnegative(),
    hot: z.number().int().nonnegative(),
    interest: z.number().int().nonnegative(),
  }),
  fallbackCount: z.number().int().nonnegative(),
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

export const adminRecommendationsContract = {
  getConfig,
  updateConfig,
  listVersions,
  rollbackVersion,
  previewFeed,
  previewHot,
};
