import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import {
  ContentTypeSchema,
  FEATURED_MAX_ITEMS,
  FEATURED_NOTE_MAX_LENGTH,
  FeaturedCuratorSchema,
  FeaturedSlotInputSchema,
  IsoDateTimeSchema,
  PositiveIntIdSchema,
  PublishStatusSchema,
} from '../common/index.ts';
import { DOMAIN_ERRORS } from '../errors.ts';

export const AdminFeaturedWorkSnapshotSchema = z.object({
  id: PositiveIntIdSchema,
  title: z.string(),
  author: z.string(),
  contentType: ContentTypeSchema,
  status: PublishStatusSchema,
  coverUrl: z.string().nullable(),
  publishedChapterCount: z.number().int().nonnegative(),
});
export type AdminFeaturedWorkSnapshot = z.infer<typeof AdminFeaturedWorkSnapshotSchema>;

export const AdminFeaturedItemSchema = z.object({
  workId: PositiveIntIdSchema,
  headline: z.string(),
  curatorAdminId: PositiveIntIdSchema.nullable(),
  curator: FeaturedCuratorSchema.nullable(),
  work: AdminFeaturedWorkSnapshotSchema.nullable(),
});
export type AdminFeaturedItem = z.infer<typeof AdminFeaturedItemSchema>;

export const AdminFeaturedStateOutputSchema = z.object({
  version: PositiveIntIdSchema.nullable(),
  updatedAt: IsoDateTimeSchema.nullable(),
  operatorNickname: z.string().nullable(),
  items: z.array(AdminFeaturedItemSchema),
});
export type AdminFeaturedStateOutput = z.infer<typeof AdminFeaturedStateOutputSchema>;

export const AdminFeaturedUpdateBodySchema = z.strictObject({
  items: z
    .array(FeaturedSlotInputSchema)
    .max(FEATURED_MAX_ITEMS, `精选最多配置 ${FEATURED_MAX_ITEMS} 部作品`)
    .refine((items) => new Set(items.map((item) => item.workId)).size === items.length, {
      message: '精选列表中不能包含重复作品',
      path: ['items'],
    }),
  note: z
    .string()
    .trim()
    .max(FEATURED_NOTE_MAX_LENGTH, `变更备注最多 ${FEATURED_NOTE_MAX_LENGTH} 字`)
    .default(''),
});
export type AdminFeaturedUpdateBody = z.infer<typeof AdminFeaturedUpdateBodySchema>;

const get = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/featured',
      inputStructure: 'detailed',
      summary: '获取首页编辑精选配置',
      tags: ['Admin / Featured'],
    }),
  )
  .output(AdminFeaturedStateOutputSchema);

const update = adminBase
  .meta(
    openapi({
      method: 'PUT',
      path: '/admin/featured',
      inputStructure: 'detailed',
      summary: '保存首页编辑精选配置',
      tags: ['Admin / Featured'],
    }),
    bodyLimit({ maxBytes: 32 * 1024 }),
  )
  .errors({
    CONFIG_VERSION_CONFLICT: DOMAIN_ERRORS.CONFIG_VERSION_CONFLICT,
  })
  .input(
    z.object({
      body: AdminFeaturedUpdateBodySchema,
    }),
  )
  .output(AdminFeaturedStateOutputSchema);

export const adminFeaturedContract = {
  get,
  update,
};
