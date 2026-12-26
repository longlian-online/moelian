import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { publicBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import {
  ContentTypeSchema,
  createPositiveIntParamSchema,
  PositiveIntIdSchema,
  QueryPositiveIntArraySchema,
  RecallSourceSchema,
} from '../common/index.ts';
import { PublicWorkSummarySchema } from './works.ts';

export const PublicRecommendationFeedQuerySchema = z.object({
  contentType: ContentTypeSchema.optional(),
  limit: createPositiveIntParamSchema(50).default(24),
  visitorId: z.uuid().optional(),
  // 临时排除列表（上限 50，仅内存过滤）：用于详情页排除当前作品，或无 visitorId / Redis 降级时前端翻页防重。
  excludeWorkIds: QueryPositiveIntArraySchema.pipe(z.array(PositiveIntIdSchema).max(50))
    .describe('临时排除的作品 ID 列表（最多 50 个），用于详情页排除当前作品或无状态翻页防重')
    .optional(),
});
export type PublicRecommendationFeedQuery = z.infer<typeof PublicRecommendationFeedQuerySchema>;

export const PublicRecommendationItemSchema = z.object({
  work: PublicWorkSummarySchema,
  recallSource: RecallSourceSchema,
  position: PositiveIntIdSchema,
});
export type PublicRecommendationItem = z.infer<typeof PublicRecommendationItemSchema>;

export const PublicRecommendationFeedOutputSchema = z.object({
  requestId: z.uuid(),
  items: z.array(PublicRecommendationItemSchema),
});
export type PublicRecommendationFeedOutput = z.infer<typeof PublicRecommendationFeedOutputSchema>;

export const PublicRecommendationDismissBodySchema = z.strictObject({
  visitorId: z.uuid(),
  workId: PositiveIntIdSchema,
});
export type PublicRecommendationDismissBody = z.infer<typeof PublicRecommendationDismissBodySchema>;

const feed = publicBase
  .meta(
    openapi({
      method: 'GET',
      path: '/public/recommendations/feed',
      inputStructure: 'detailed',
      summary: '获取双路推荐作品流',
      tags: ['Public / Recommendations'],
    }),
  )
  .input(
    z.object({
      query: PublicRecommendationFeedQuerySchema,
    }),
  )
  .output(PublicRecommendationFeedOutputSchema);

const dismiss = publicBase
  .meta(
    openapi({
      method: 'POST',
      path: '/public/recommendations/dismiss',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '标记推荐作品不感兴趣并写入长期排除集',
      tags: ['Public / Recommendations'],
    }),
    bodyLimit({ maxBytes: 8 * 1024 }),
  )
  .input(
    z.object({
      body: PublicRecommendationDismissBodySchema,
    }),
  )
  .output(z.void());

export const publicRecommendationsContract = {
  feed,
  dismiss,
};
