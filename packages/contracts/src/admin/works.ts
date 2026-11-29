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
  QueryBooleanSchema,
  QueryStringArraySchema,
  SerialStatusSchema,
  SortOrderSchema,
  StatusSchema,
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
  .optional();

export const AdminWorkListQuerySchema = createPaginationQuerySchema({
  defaultPage: 1,
  defaultLimit: 20,
  maxLimit: 100,
})
  .extend({
    id: PositiveIntIdParamSchema.optional(),
    contentType: ContentTypeSchema.optional(),
    lengthType: LengthTypeSchema.optional(),
    status: StatusSchema.optional(),
    typeId: PositiveIntIdParamSchema.optional(),
    serialStatus: SerialStatusSchema.optional(),
    author: z.string().min(1, '作者名不能为空').max(32, '作者名最多32个字符').optional(),
    title: z.string().min(1, '标题不能为空').max(64, '标题最多64个字符').optional(),
    tags: QueryStringArraySchema.optional(),
    sortBy: AdminWorkSortKeySchema.optional(),
    sortOrder: SortOrderSchema.optional(),
    boundToTagId: PositiveIntIdParamSchema.optional(),
    boundToTag: QueryBooleanSchema.optional(),
  })
  .strict();
export type AdminWorkListQuery = z.infer<typeof AdminWorkListQuerySchema>;

export const AdminWorkListItemSchema = z.object({
  id: PositiveIntIdSchema,
  bizNo: z.string().min(1),
  title: z.string(),
  author: z.string(),
  group: z.string().nullable(),
  contentType: ContentTypeSchema,
  lengthType: LengthTypeSchema,
  serialStatus: SerialStatusSchema,
  status: StatusSchema,
  description: z.string(),
  coverUrl: z.string(),
  tags: z.array(z.string()),
  viewCount: z.number().int().nonnegative(),
  chapterViewCount: z.number().int().nonnegative(),
  createdAt: IsoDateTimeSchema,
});
export type AdminWorkListItem = z.infer<typeof AdminWorkListItemSchema>;

export const AdminWorkDetailSchema = AdminWorkListItemSchema.extend({
  typeId: PositiveIntIdSchema.nullable(),
  coverId: PositiveIntIdSchema.nullable(),
  tagIds: z.array(PositiveIntIdSchema),
  updatedAt: IsoDateTimeSchema.nullable(),
});
export type AdminWorkDetail = z.infer<typeof AdminWorkDetailSchema>;

export const AdminWorkListOutputSchema = createPaginatedSchema(AdminWorkListItemSchema);
export type AdminWorkListOutput = z.infer<typeof AdminWorkListOutputSchema>;

export const AdminWorkCreateBodySchema = z.object({
  title: z.string().min(1, '标题不能为空').max(64, '标题最多64个字符'),
  typeId: PositiveIntIdSchema.optional(),
  contentType: ContentTypeSchema,
  author: z.string().min(1, '作者不能为空').max(32, '作者名最多32个字符'),
  group: AdminWorkGroupSchema,
  description: z.string().min(1, '描述不能为空').max(512, '描述最多512个字符'),
  lengthType: LengthTypeSchema,
});
export type AdminWorkCreateBody = z.infer<typeof AdminWorkCreateBodySchema>;

export const AdminWorkCreateOutputSchema = z.object({
  id: PositiveIntIdSchema,
  bizNo: z.string().min(1),
});
export type AdminWorkCreateOutput = z.infer<typeof AdminWorkCreateOutputSchema>;

export const AdminWorkUpdateBodySchema = AdminWorkCreateBodySchema.extend({
  serialStatus: SerialStatusSchema,
});
export type AdminWorkUpdateBody = z.infer<typeof AdminWorkUpdateBodySchema>;

export const AdminWorkUpdateCoverBodySchema = z.object({
  coverId: PositiveIntIdSchema,
});
export type AdminWorkUpdateCoverBody = z.infer<typeof AdminWorkUpdateCoverBodySchema>;

export const AdminWorkUpdateStatusBodySchema = z.object({
  status: StatusSchema,
});
export type AdminWorkUpdateStatusBody = z.infer<typeof AdminWorkUpdateStatusBodySchema>;

export const AdminWorkUpdateTagsBodySchema = z.object({
  tagIds: z.array(PositiveIntIdSchema),
});
export type AdminWorkUpdateTagsBody = z.infer<typeof AdminWorkUpdateTagsBodySchema>;

export const AdminWorkPublishAllOutputSchema = z.object({
  published: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
});
export type AdminWorkPublishAllOutput = z.infer<typeof AdminWorkPublishAllOutputSchema>;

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
      summary: '创建作品',
      tags: ['Admin / Works'],
    }),
  )
  .errors({
    WORK_TITLE_CONFLICT: DOMAIN_ERRORS.WORK_TITLE_CONFLICT,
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
      summary: '更新作品信息',
      tags: ['Admin / Works'],
    }),
  )
  .errors({
    WORK_TITLE_CONFLICT: DOMAIN_ERRORS.WORK_TITLE_CONFLICT,
  })
  .input(
    z.object({
      params: AdminWorkIdParamsSchema,
      body: AdminWorkUpdateBodySchema,
    }),
  )
  .output(z.void());

const updateCover = adminBase
  .meta(
    openapi({
      method: 'PATCH',
      path: '/admin/works/{id}/cover',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '更新作品封面',
      tags: ['Admin / Works'],
    }),
  )
  .input(
    z.object({
      params: AdminWorkIdParamsSchema,
      body: AdminWorkUpdateCoverBodySchema,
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
      summary: '更新作品启用状态',
      tags: ['Admin / Works'],
    }),
  )
  .input(
    z.object({
      params: AdminWorkIdParamsSchema,
      body: AdminWorkUpdateStatusBodySchema,
    }),
  )
  .output(z.void());

const publishAll = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/works/{id}/publish-all',
      inputStructure: 'detailed',
      summary: '一键发布作品下全部可发布章节',
      tags: ['Admin / Works'],
    }),
  )
  .input(
    z.object({
      params: AdminWorkIdParamsSchema,
    }),
  )
  .output(AdminWorkPublishAllOutputSchema);

const updateTags = adminBase
  .meta(
    openapi({
      method: 'PATCH',
      path: '/admin/works/{id}/tags',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '更新作品标签绑定',
      tags: ['Admin / Works'],
    }),
  )
  .errors({
    TAG_NOT_FOUND: DOMAIN_ERRORS.TAG_NOT_FOUND,
  })
  .input(
    z.object({
      params: AdminWorkIdParamsSchema,
      body: AdminWorkUpdateTagsBodySchema,
    }),
  )
  .output(z.void());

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
  updateCover,
  updateStatus,
  publishAll,
  updateTags,
  delete: remove,
};
