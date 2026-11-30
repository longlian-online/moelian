import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import {
  ContentTypeSchema,
  createPaginatedSchema,
  createPaginationQuerySchema,
  IsoDateTimeSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  StatusSchema,
} from '../common/index.ts';
import { DOMAIN_ERRORS } from '../errors.ts';

export const AdminChapterIdParamsSchema = z.object({
  id: PositiveIntIdParamSchema,
});
export type AdminChapterIdParams = z.infer<typeof AdminChapterIdParamsSchema>;

export const AdminChapterListQuerySchema = createPaginationQuerySchema({
  defaultPage: 1,
  defaultLimit: 20,
  maxLimit: 100,
})
  .extend({
    id: PositiveIntIdParamSchema.optional(),
    workId: PositiveIntIdParamSchema.optional(),
    status: StatusSchema.optional(),
    contentType: ContentTypeSchema.optional(),
    title: z.string().min(1, '标题不能为空').max(128, '标题最多128个字符').optional(),
  })
  .strict();
export type AdminChapterListQuery = z.infer<typeof AdminChapterListQuerySchema>;

export const AdminChapterListItemSchema = z.object({
  id: PositiveIntIdSchema,
  bizNo: z.string().min(1),
  workId: PositiveIntIdSchema,
  no: z.number().int(),
  priority: z.number().int(),
  title: z.string(),
  contentType: ContentTypeSchema,
  status: StatusSchema,
  uploaderId: PositiveIntIdSchema.nullable(),
  productReady: z.boolean(),
  viewCount: z.number().int().nonnegative(),
  createdAt: IsoDateTimeSchema,
});
export type AdminChapterListItem = z.infer<typeof AdminChapterListItemSchema>;

export const AdminChapterListOutputSchema = createPaginatedSchema(AdminChapterListItemSchema);
export type AdminChapterListOutput = z.infer<typeof AdminChapterListOutputSchema>;

export const AdminChapterUpdateBodySchema = z.object({
  priority: z.number().int().min(1),
  title: z.string().trim().min(1, '标题不能为空').max(128, '标题最多128个字符'),
});
export type AdminChapterUpdateBody = z.infer<typeof AdminChapterUpdateBodySchema>;

export const AdminChapterUpdateStatusBodySchema = z.object({
  status: StatusSchema,
});
export type AdminChapterUpdateStatusBody = z.infer<typeof AdminChapterUpdateStatusBodySchema>;

const list = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/chapters',
      inputStructure: 'detailed',
      summary: '分页查询后台章节列表',
      tags: ['Admin / Chapters'],
    }),
  )
  .input(
    z.object({
      query: AdminChapterListQuerySchema,
    }),
  )
  .output(AdminChapterListOutputSchema);

const update = adminBase
  .meta(
    openapi({
      method: 'PUT',
      path: '/admin/chapters/{id}',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '更新章节标题与排序优先级',
      tags: ['Admin / Chapters'],
    }),
  )
  .errors({
    CHAPTER_TITLE_CONFLICT: DOMAIN_ERRORS.CHAPTER_TITLE_CONFLICT,
    CHAPTER_UPLOADING: DOMAIN_ERRORS.CHAPTER_UPLOADING,
  })
  .input(
    z.object({
      params: AdminChapterIdParamsSchema,
      body: AdminChapterUpdateBodySchema,
    }),
  )
  .output(z.void());

const updateStatus = adminBase
  .meta(
    openapi({
      method: 'PATCH',
      path: '/admin/chapters/{id}/status',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '上下架章节',
      tags: ['Admin / Chapters'],
    }),
  )
  .errors({
    RESOURCE_NOT_READY: DOMAIN_ERRORS.RESOURCE_NOT_READY,
  })
  .input(
    z.object({
      params: AdminChapterIdParamsSchema,
      body: AdminChapterUpdateStatusBodySchema,
    }),
  )
  .output(z.void());

const remove = adminBase
  .meta(
    openapi({
      method: 'DELETE',
      path: '/admin/chapters/{id}',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '删除章节',
      tags: ['Admin / Chapters'],
    }),
  )
  .input(
    z.object({
      params: AdminChapterIdParamsSchema,
    }),
  )
  .output(z.void());

export const adminChaptersContract = {
  list,
  update,
  updateStatus,
  delete: remove,
};
