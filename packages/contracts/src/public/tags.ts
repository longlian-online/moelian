import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { publicBase } from '../base.ts';
import { PositiveIntIdParamSchema, PositiveIntIdSchema, TagKindSchema } from '../common/index.ts';

export const PublicTagIdParamsSchema = z.object({
  tagId: PositiveIntIdParamSchema,
});
export type PublicTagIdParams = z.infer<typeof PublicTagIdParamsSchema>;

export const PublicTagItemSchema = z.object({
  id: PositiveIntIdSchema,
  kind: TagKindSchema,
  name: z.string(),
  coverUrl: z.string().nullable(),
  thumbnailUrl: z.string().nullable().optional(),
  workTotal: z.number().int().nonnegative(),
});
export type PublicTagItem = z.infer<typeof PublicTagItemSchema>;

const listAll = publicBase
  .meta(
    openapi({
      method: 'GET',
      path: '/public/tags',
      inputStructure: 'detailed',
      summary: '获取全量公开标签及已发布作品数',
      tags: ['Public / Tags'],
    }),
  )
  .output(z.array(PublicTagItemSchema));

export const publicTagsContract = {
  listAll,
};
