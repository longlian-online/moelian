import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { publicBase } from '../base.ts';
import { ContentTypeSchema, IsoDateTimeSchema, PositiveIntIdSchema } from '../common/index.ts';

export const PublicSitemapWorkItemSchema = z.object({
  id: PositiveIntIdSchema,
  contentType: ContentTypeSchema,
  updatedAt: IsoDateTimeSchema,
  // 可选以兼容滚动发布或 API 回退到旧版本期间的响应契约。
  coverUrl: z.string().nullable().optional(),
});
export type PublicSitemapWorkItem = z.infer<typeof PublicSitemapWorkItemSchema>;

export const PublicSitemapTagItemSchema = z.object({
  id: PositiveIntIdSchema,
  updatedAt: IsoDateTimeSchema,
});
export type PublicSitemapTagItem = z.infer<typeof PublicSitemapTagItemSchema>;

export const PublicSitemapOutputSchema = z.object({
  works: z.array(PublicSitemapWorkItemSchema),
  tags: z.array(PublicSitemapTagItemSchema),
});
export type PublicSitemapOutput = z.infer<typeof PublicSitemapOutputSchema>;

const get = publicBase
  .meta(
    openapi({
      method: 'GET',
      path: '/public/sitemap',
      inputStructure: 'detailed',
      summary: '获取站点地图索引数据',
      tags: ['Public / Sitemap'],
    }),
  )
  .output(PublicSitemapOutputSchema);

export const publicSitemapContract = {
  get,
};
