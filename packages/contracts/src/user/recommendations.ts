import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { userBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import {
  ContentTypeSchema,
  createPositiveIntParamSchema,
  PositiveIntIdSchema,
  QueryPositiveIntArraySchema,
} from '../common/index.ts';
import { PublicRecommendationFeedOutputSchema } from '../public/recommendations.ts';
import { rateLimit } from '../rate-limit-meta.ts';

const USER_RECOMMENDATION_DISMISS_BODY_MAX_BYTES = 4 * 1024;

export const UserRecommendationFeedQuerySchema = z.object({
  contentType: ContentTypeSchema.optional(),
  limit: createPositiveIntParamSchema(50).default(24),
  // 临时排除列表（上限 50，仅内存过滤）：用于详情页排除当前作品，或 Redis 降级时前端翻页防重。
  excludeWorkIds: QueryPositiveIntArraySchema.pipe(z.array(PositiveIntIdSchema).max(50))
    .describe('临时排除的作品 ID 列表（最多 50 个），用于详情页排除当前作品或无状态翻页防重')
    .optional(),
});
export type UserRecommendationFeedQuery = z.infer<typeof UserRecommendationFeedQuerySchema>;

export const UserRecommendationDismissBodySchema = z.strictObject({
  workId: PositiveIntIdSchema,
});
export type UserRecommendationDismissBody = z.infer<typeof UserRecommendationDismissBodySchema>;

const feed = userBase
  .meta(
    openapi({
      method: 'GET',
      path: '/user/recommendations/feed',
      inputStructure: 'detailed',
      summary: '获取当前登录读者的双路推荐作品流',
      tags: ['User / Recommendations'],
    }),
  )
  .input(
    z.object({
      query: UserRecommendationFeedQuerySchema,
    }),
  )
  .output(PublicRecommendationFeedOutputSchema);

const dismiss = userBase
  .meta(
    openapi({
      method: 'POST',
      path: '/user/recommendations/dismiss',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '为当前登录读者标记推荐作品不感兴趣并写入长期排除集',
      tags: ['User / Recommendations'],
    }),
    bodyLimit({ maxBytes: USER_RECOMMENDATION_DISMISS_BODY_MAX_BYTES }),
    rateLimit({
      defaultRule: {
        enabled: true,
        perIp: { windowSeconds: 60, maxRequests: 60, blockSeconds: 0 },
        globalHourlyBudget: null,
      },
    }),
  )
  .input(
    z.object({
      body: UserRecommendationDismissBodySchema,
    }),
  )
  .output(z.void());

export const userRecommendationsContract = {
  feed,
  dismiss,
};
