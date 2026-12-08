import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import {
  createPaginatedSchema,
  createPaginationQuerySchema,
  IsoDateTimeSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  TagKindSchema,
} from '../common/index.ts';
import { DOMAIN_ERRORS } from '../errors.ts';

export const AdminTagIdParamsSchema = z.object({
  id: PositiveIntIdParamSchema,
});
export type AdminTagIdParams = z.infer<typeof AdminTagIdParamsSchema>;

export const AdminTagListQuerySchema = createPaginationQuerySchema({
  defaultPage: 1,
  defaultLimit: 20,
  maxLimit: 100,
})
  .extend({
    kind: TagKindSchema.optional(),
    q: z.string().trim().min(1).max(64).optional(),
  })
  .strict();
export type AdminTagListQuery = z.infer<typeof AdminTagListQuerySchema>;

export const AdminTagListItemSchema = z.object({
  id: PositiveIntIdSchema,
  kind: TagKindSchema,
  name: z.string(),
  coverId: PositiveIntIdSchema.nullable(),
  coverUrl: z.string().nullable(),
  workTotal: z.number().int().nonnegative(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type AdminTagListItem = z.infer<typeof AdminTagListItemSchema>;

export const AdminTagListOutputSchema = createPaginatedSchema(AdminTagListItemSchema);
export type AdminTagListOutput = z.infer<typeof AdminTagListOutputSchema>;

export const AdminTagAllItemSchema = z.object({
  id: PositiveIntIdSchema,
  kind: TagKindSchema,
  name: z.string(),
  coverUrl: z.string().nullable(),
  workTotal: z.number().int().nonnegative(),
  createdAt: IsoDateTimeSchema,
});
export type AdminTagAllItem = z.infer<typeof AdminTagAllItemSchema>;

const AdminTagNameSchema = z
  .string()
  .trim()
  .min(1, '标签名称不能为空')
  .max(32, '标签名称最多32个字符');

export const AdminTagCreateBodySchema = z.object({
  name: AdminTagNameSchema,
  kind: TagKindSchema.default('Genre'),
  coverId: PositiveIntIdSchema.nullable().optional(),
});
export type AdminTagCreateBody = z.infer<typeof AdminTagCreateBodySchema>;

export const AdminTagUpdateBodySchema = z.object({
  name: AdminTagNameSchema,
  kind: TagKindSchema.optional(),
  coverId: PositiveIntIdSchema.nullable().optional(),
});
export type AdminTagUpdateBody = z.infer<typeof AdminTagUpdateBodySchema>;

export const AdminTagCreateOutputSchema = z.object({
  id: PositiveIntIdSchema,
});
export type AdminTagCreateOutput = z.infer<typeof AdminTagCreateOutputSchema>;

export const AdminTagWorkBindingSchema = z.object({
  workId: PositiveIntIdSchema,
  bound: z.boolean(),
});
export type AdminTagWorkBinding = z.infer<typeof AdminTagWorkBindingSchema>;

export const AdminTagSyncWorksBodySchema = z.object({
  bindings: z
    .array(AdminTagWorkBindingSchema)
    .min(1, '请至少修改一个作品')
    .max(500, '一次最多修改 500 个作品'),
});
export type AdminTagSyncWorksBody = z.infer<typeof AdminTagSyncWorksBodySchema>;

export const AdminTagSyncWorksOutputSchema = z.object({
  added: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
});
export type AdminTagSyncWorksOutput = z.infer<typeof AdminTagSyncWorksOutputSchema>;

const list = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/tags',
      inputStructure: 'detailed',
      summary: '分页查询后台标签列表',
      tags: ['Admin / Tags'],
    }),
  )
  .input(
    z.object({
      query: AdminTagListQuerySchema,
    }),
  )
  .output(AdminTagListOutputSchema);

const listAll = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/tags/all',
      inputStructure: 'detailed',
      summary: '查询后台全量标签列表',
      tags: ['Admin / Tags'],
    }),
  )
  .output(z.array(AdminTagAllItemSchema));

const create = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/tags',
      inputStructure: 'detailed',
      successStatus: 201,
      summary: '创建标签',
      tags: ['Admin / Tags'],
    }),
  )
  .errors({
    TAG_CONFLICT: DOMAIN_ERRORS.TAG_CONFLICT,
    RESOURCE_INVALID: DOMAIN_ERRORS.RESOURCE_INVALID,
  })
  .input(
    z.object({
      body: AdminTagCreateBodySchema,
    }),
  )
  .output(AdminTagCreateOutputSchema);

const update = adminBase
  .meta(
    openapi({
      method: 'PUT',
      path: '/admin/tags/{id}',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '更新标签',
      tags: ['Admin / Tags'],
    }),
  )
  .errors({
    TAG_CONFLICT: DOMAIN_ERRORS.TAG_CONFLICT,
    TAG_NOT_FOUND: DOMAIN_ERRORS.TAG_NOT_FOUND,
    TAG_KIND_LOCKED: DOMAIN_ERRORS.TAG_KIND_LOCKED,
    RESOURCE_INVALID: DOMAIN_ERRORS.RESOURCE_INVALID,
  })
  .input(
    z.object({
      params: AdminTagIdParamsSchema,
      body: AdminTagUpdateBodySchema,
    }),
  )
  .output(z.void());

const syncWorks = adminBase
  .meta(
    openapi({
      method: 'PATCH',
      path: '/admin/tags/{id}/works',
      inputStructure: 'detailed',
      summary: '按标签批量同步作品绑定',
      tags: ['Admin / Tags'],
    }),
  )
  .errors({
    TAG_NOT_FOUND: DOMAIN_ERRORS.TAG_NOT_FOUND,
  })
  .input(
    z.object({
      params: AdminTagIdParamsSchema,
      body: AdminTagSyncWorksBodySchema,
    }),
  )
  .output(AdminTagSyncWorksOutputSchema);

const remove = adminBase
  .meta(
    openapi({
      method: 'DELETE',
      path: '/admin/tags/{id}',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '删除标签',
      tags: ['Admin / Tags'],
    }),
  )
  .errors({
    TAG_NOT_FOUND: DOMAIN_ERRORS.TAG_NOT_FOUND,
    TAG_IN_USE: DOMAIN_ERRORS.TAG_IN_USE,
  })
  .input(
    z.object({
      params: AdminTagIdParamsSchema,
    }),
  )
  .output(z.void());

export const adminTagsContract = {
  list,
  listAll,
  create,
  update,
  syncWorks,
  delete: remove,
};
