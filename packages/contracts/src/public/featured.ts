import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { publicBase } from '../base.ts';
import { FeaturedCuratorSchema, PositiveIntIdSchema } from '../common/index.ts';
import { PublicWorkSummarySchema } from './works.ts';

export const PublicFeaturedItemSchema = z.object({
  work: PublicWorkSummarySchema,
  firstChapterId: PositiveIntIdSchema.nullable(),
  headline: z.string().nullable(),
  curator: FeaturedCuratorSchema.nullable(),
});
export type PublicFeaturedItem = z.infer<typeof PublicFeaturedItemSchema>;

export const PublicFeaturedOutputSchema = z.object({
  items: z.array(PublicFeaturedItemSchema),
});
export type PublicFeaturedOutput = z.infer<typeof PublicFeaturedOutputSchema>;

const list = publicBase
  .meta(
    openapi({
      method: 'GET',
      path: '/public/featured',
      inputStructure: 'detailed',
      summary: '获取首页编辑精选轮播列表',
      tags: ['Public / Featured'],
    }),
  )
  .output(PublicFeaturedOutputSchema);

export const publicFeaturedContract = {
  list,
};
