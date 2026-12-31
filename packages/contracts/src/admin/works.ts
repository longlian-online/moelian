import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import {
  AdminWorkSortKeySchema,
  ContentTypeSchema,
  createPaginatedSchema,
  createPaginationQuerySchema,
  IsoDateTimeSchema,
  LengthTypeSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  PublishStatusSchema,
  QueryBooleanSchema,
  QueryPositiveIntArraySchema,
  SerialStatusSchema,
  SortOrderSchema,
  WorkTagBadgeSchema,
} from '../common/index.ts';
import { DOMAIN_ERRORS } from '../errors.ts';

export const AdminWorkIdParamsSchema = z.object({
  id: PositiveIntIdParamSchema,
});
export type AdminWorkIdParams = z.infer<typeof AdminWorkIdParamsSchema>;

const AdminWorkGroupSchema = z
  .string()
  .trim()
  .max(32, '汉化组名最多32个字符')
  .transform((value) => value || null)
  .nullable()
  .default(null);

const AdminWorkTagIdsSchema = z
  .array(PositiveIntIdSchema)
  .max(50, '标签最多选择50个')
  .transform((ids) => [...new Set(ids)]);

export const AdminWorkListQuerySchema = createPaginationQuerySchema({
  defaultPage: 1,
  defaultLimit: 24,
  maxLimit: 100,
})
  .extend({
    q: z.string().trim().min(1).max(100).optional(),
    status: PublishStatusSchema.optional(),
    contentType: ContentTypeSchema.optional(),
    lengthType: LengthTypeSchema.optional(),
    serialStatus: SerialStatusSchema.optional(),
    tagIds: QueryPositiveIntArraySchema.optional(),
    hasReadyDraft: QueryBooleanSchema.optional(),
    boundToTagId: PositiveIntIdParamSchema.optional(),
    boundToTag: QueryBooleanSchema.optional(),
    sort: AdminWorkSortKeySchema.optional(),
    order: SortOrderSchema.optional(),
  })
  .strict();
export type AdminWorkListQuery = z.infer<typeof AdminWorkListQuerySchema>;

export const AdminWorkListItemSchema = z.object({
  id: PositiveIntIdSchema,
  title: z.string(),
  author: z.string(),
  group: z.string().nullable(),
  contentType: ContentTypeSchema,
  lengthType: LengthTypeSchema,
  serialStatus: SerialStatusSchema,
  status: PublishStatusSchema,
  description: z.string(),
  coverUrl: z.string().nullable(),
  tags: z.array(WorkTagBadgeSchema),
  publishedChapterCount: z.number().int().nonnegative(),
  totalChapterCount: z.number().int().nonnegative(),
  readyDraftChapterCount: z.number().int().nonnegative(),
  classificationCount: z.number().int().nonnegative(),
  viewCount: z.number().int().nonnegative(),
  chapterViewCount: z.number().int().nonnegative(),
  publishedAt: IsoDateTimeSchema.nullable(),
  lastChapterPublishedAt: IsoDateTimeSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type AdminWorkListItem = z.infer<typeof AdminWorkListItemSchema>;

export const AdminWorkDetailSchema = AdminWorkListItemSchema.extend({
  coverId: PositiveIntIdSchema.nullable(),
});
export type AdminWorkDetail = z.infer<typeof AdminWorkDetailSchema>;

export const AdminWorkListOutputSchema = createPaginatedSchema(AdminWorkListItemSchema);
export type AdminWorkListOutput = z.infer<typeof AdminWorkListOutputSchema>;

const AdminWorkBaseBodyShape = {
  title: z.string().trim().min(1, '标题不能为空').max(64, '标题最多64个字符'),
  contentType: ContentTypeSchema,
  author: z.string().trim().min(1, '作者不能为空').max(32, '作者名最多32个字符'),
  group: AdminWorkGroupSchema,
  description: z.string().trim().max(512, '描述最多512个字符').default(''),
  // 篇幅已改为后端按已发布章节体量自动归类，保留可选入参仅用于向后兼容旧客户端。
  lengthType: LengthTypeSchema.optional(),
};

export const AdminWorkCreateBodySchema = z.object({
  ...AdminWorkBaseBodyShape,
  serialStatus: SerialStatusSchema.default('Serializing'),
  coverId: PositiveIntIdSchema.nullable().optional(),
  tagIds: AdminWorkTagIdsSchema.default([]),
});
export type AdminWorkCreateBody = z.infer<typeof AdminWorkCreateBodySchema>;

export const AdminWorkCreateOutputSchema = z.object({
  id: PositiveIntIdSchema,
});
export type AdminWorkCreateOutput = z.infer<typeof AdminWorkCreateOutputSchema>;

export const AdminWorkUpdateBodySchema = z.object({
  ...AdminWorkBaseBodyShape,
  serialStatus: SerialStatusSchema,
  coverId: PositiveIntIdSchema.nullable(),
  tagIds: AdminWorkTagIdsSchema,
});
export type AdminWorkUpdateBody = z.infer<typeof AdminWorkUpdateBodySchema>;

export const AdminWorkUpdateStatusBodySchema = z.object({
  status: PublishStatusSchema,
});
export type AdminWorkUpdateStatusBody = z.infer<typeof AdminWorkUpdateStatusBodySchema>;

export const AdminWorkApplyTagBodySchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('addGenre'),
    tagId: PositiveIntIdSchema,
  }),
  z.object({
    action: z.literal('removeGenre'),
    tagId: PositiveIntIdSchema,
  }),
  z.object({
    action: z.literal('setEnding'),
    tagId: PositiveIntIdSchema.nullable(),
  }),
]);
export type AdminWorkApplyTagBody = z.infer<typeof AdminWorkApplyTagBodySchema>;

export const AdminWorkApplyTagOutputSchema = z.object({
  tags: z.array(WorkTagBadgeSchema),
});
export type AdminWorkApplyTagOutput = z.infer<typeof AdminWorkApplyTagOutputSchema>;

const list = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/works',
      inputStructure: 'detailed',
      summary: '分页查询后台作品列表',
      tags: ['Admin / Works'],
    }),
  )
  .input(
    z.object({
      query: AdminWorkListQuerySchema,
    }),
  )
  .output(AdminWorkListOutputSchema);

const get = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/works/{id}',
      inputStructure: 'detailed',
      summary: '获取后台作品详情',
      tags: ['Admin / Works'],
    }),
  )
  .input(
    z.object({
      params: AdminWorkIdParamsSchema,
    }),
  )
  .output(AdminWorkDetailSchema);

const create = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/works',
      inputStructure: 'detailed',
      successStatus: 201,
      summary: '单步原子创建作品',
      tags: ['Admin / Works'],
    }),
  )
  .errors({
    WORK_TITLE_CONFLICT: DOMAIN_ERRORS.WORK_TITLE_CONFLICT,
    TAG_NOT_FOUND: DOMAIN_ERRORS.TAG_NOT_FOUND,
    MULTIPLE_ENDING_TAGS: DOMAIN_ERRORS.MULTIPLE_ENDING_TAGS,
    RESOURCE_INVALID: DOMAIN_ERRORS.RESOURCE_INVALID,
  })
  .input(
    z.object({
      body: AdminWorkCreateBodySchema,
    }),
  )
  .output(AdminWorkCreateOutputSchema);

const update = adminBase
  .meta(
    openapi({
      method: 'PUT',
      path: '/admin/works/{id}',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '原子保存作品信息、封面与标签',
      tags: ['Admin / Works'],
    }),
  )
  .errors({
    WORK_TITLE_CONFLICT: DOMAIN_ERRORS.WORK_TITLE_CONFLICT,
    WORK_CONTENT_TYPE_LOCKED: DOMAIN_ERRORS.WORK_CONTENT_TYPE_LOCKED,
    TAG_NOT_FOUND: DOMAIN_ERRORS.TAG_NOT_FOUND,
    MULTIPLE_ENDING_TAGS: DOMAIN_ERRORS.MULTIPLE_ENDING_TAGS,
    RESOURCE_INVALID: DOMAIN_ERRORS.RESOURCE_INVALID,
  })
  .input(
    z.object({
      params: AdminWorkIdParamsSchema,
      body: AdminWorkUpdateBodySchema,
    }),
  )
  .output(z.void());

const updateStatus = adminBase
  .meta(
    openapi({
      method: 'PATCH',
      path: '/admin/works/{id}/status',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '更新作品上下架状态',
      tags: ['Admin / Works'],
    }),
  )
  .errors({
    WORK_NO_PUBLISHED_CHAPTERS: DOMAIN_ERRORS.WORK_NO_PUBLISHED_CHAPTERS,
  })
  .input(
    z.object({
      params: AdminWorkIdParamsSchema,
      body: AdminWorkUpdateStatusBodySchema,
    }),
  )
  .output(z.void());

const applyTag = adminBase
  .meta(
    openapi({
      method: 'PATCH',
      path: '/admin/works/{id}/tags/apply',
      inputStructure: 'detailed',
      summary: '原地采纳或调整作品题材与结局标签',
      tags: ['Admin / Works'],
    }),
  )
  .errors({
    TAG_NOT_FOUND: DOMAIN_ERRORS.TAG_NOT_FOUND,
  })
  .input(
    z.object({
      params: AdminWorkIdParamsSchema,
      body: AdminWorkApplyTagBodySchema,
    }),
  )
  .output(AdminWorkApplyTagOutputSchema);

const remove = adminBase
  .meta(
    openapi({
      method: 'DELETE',
      path: '/admin/works/{id}',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '删除作品',
      tags: ['Admin / Works'],
    }),
  )
  .errors({
    WORK_HAS_CHAPTERS: DOMAIN_ERRORS.WORK_HAS_CHAPTERS,
  })
  .input(
    z.object({
      params: AdminWorkIdParamsSchema,
    }),
  )
  .output(z.void());

export const adminWorksContract = {
  list,
  get,
  create,
  update,
  updateStatus,
  applyTag,
  delete: remove,
};
