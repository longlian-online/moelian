import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import {
  createPaginatedSchema,
  IsoDateTimeSchema,
  NOVEL_IMAGE_NAME_PATTERN,
  NOVEL_INDEX_MAX_BYTES,
  NovelIndexSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  PublishStatusSchema,
  SortOrderSchema,
} from '../common/index.ts';
import { DOMAIN_ERRORS } from '../errors.ts';

export const AdminChapterIdParamsSchema = z.object({
  id: PositiveIntIdParamSchema,
});
export type AdminChapterIdParams = z.infer<typeof AdminChapterIdParamsSchema>;

export const AdminChapterWorkIdParamsSchema = z.object({
  workId: PositiveIntIdParamSchema,
});
export type AdminChapterWorkIdParams = z.infer<typeof AdminChapterWorkIdParamsSchema>;

export const AdminChapterListQuerySchema = z
  .object({
    q: z.string().trim().min(1).max(128).optional(),
    status: PublishStatusSchema.optional(),
    order: SortOrderSchema.default('desc'),
  })
  .strict();
export type AdminChapterListQuery = z.infer<typeof AdminChapterListQuerySchema>;

export const AdminChapterListItemSchema = z.object({
  id: PositiveIntIdSchema,
  workId: PositiveIntIdSchema,
  title: z.string(),
  sortOrder: z.number().int().positive(),
  pageCount: z.number().int().nonnegative().nullable(),
  wordCount: z.number().int().nonnegative().nullable(),
  status: PublishStatusSchema,
  publishedAt: IsoDateTimeSchema.nullable(),
  productReady: z.boolean(),
  viewCount: z.number().int().nonnegative(),
  uploaderId: PositiveIntIdSchema.nullable(),
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});
export type AdminChapterListItem = z.infer<typeof AdminChapterListItemSchema>;

export const AdminChapterListOutputSchema = createPaginatedSchema(AdminChapterListItemSchema);
export type AdminChapterListOutput = z.infer<typeof AdminChapterListOutputSchema>;

export const AdminChapterPreviewNovelBlockSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('text'),
    content: z.string(),
  }),
  z.object({
    type: z.literal('img'),
    url: z.string().min(1),
    imageKey: z.string().regex(NOVEL_IMAGE_NAME_PATTERN).optional(),
  }),
]);
export type AdminChapterPreviewNovelBlock = z.infer<typeof AdminChapterPreviewNovelBlockSchema>;

export const AdminChapterPreviewOutputSchema = z.discriminatedUnion('contentType', [
  z.object({
    chapterId: PositiveIntIdSchema,
    workId: PositiveIntIdSchema,
    title: z.string(),
    contentType: z.literal('Manga'),
    pageCount: z.number().int().nonnegative(),
    urls: z.array(z.string().min(1)),
  }),
  z.object({
    chapterId: PositiveIntIdSchema,
    workId: PositiveIntIdSchema,
    title: z.string(),
    contentType: z.literal('Novel'),
    wordCount: z.number().int().nonnegative().nullable(),
    blocks: z.array(AdminChapterPreviewNovelBlockSchema),
  }),
]);
export type AdminChapterPreviewOutput = z.infer<typeof AdminChapterPreviewOutputSchema>;

export const AdminChapterUpdateBodySchema = z.object({
  title: z.string().trim().min(1, '标题不能为空').max(128, '标题最多128个字符'),
});
export type AdminChapterUpdateBody = z.infer<typeof AdminChapterUpdateBodySchema>;

export const AdminChapterReorderBodySchema = z.object({
  chapterIds: z
    .array(PositiveIntIdSchema)
    .min(1, '章节列表不能为空')
    .max(2000, '单次最多重排 2000 话章节')
    .refine((ids) => new Set(ids).size === ids.length, '章节顺序列表中不能包含重复章节'),
});
export type AdminChapterReorderBody = z.infer<typeof AdminChapterReorderBodySchema>;

const AdminChapterBatchIdsSchema = z
  .array(PositiveIntIdSchema)
  .min(1, '请至少选择一个章节')
  .max(500, '单次最多操作 500 个章节')
  .transform((ids) => [...new Set(ids)]);

export const AdminWorkChapterSyncSchema = z.object({
  workAutoUnpublished: z.boolean(),
  workStatus: PublishStatusSchema,
  lastChapterPublishedAt: IsoDateTimeSchema.nullable(),
});
export type AdminWorkChapterSync = z.infer<typeof AdminWorkChapterSyncSchema>;

export const AdminChapterBatchStatusBodySchema = z.object({
  chapterIds: AdminChapterBatchIdsSchema,
  status: PublishStatusSchema,
  publishWork: z.boolean().optional(),
});
export type AdminChapterBatchStatusBody = z.infer<typeof AdminChapterBatchStatusBodySchema>;

export const AdminChapterPublishAllBodySchema = z.object({
  publishWork: z.boolean().optional(),
});
export type AdminChapterPublishAllBody = z.infer<typeof AdminChapterPublishAllBodySchema>;

export const AdminChapterStatusMutationOutputSchema = AdminWorkChapterSyncSchema.extend({
  affectedCount: z.number().int().nonnegative(),
  skippedCount: z.number().int().nonnegative(),
});
export type AdminChapterStatusMutationOutput = z.infer<
  typeof AdminChapterStatusMutationOutputSchema
>;

export const AdminChapterBatchDeleteBodySchema = z.object({
  chapterIds: AdminChapterBatchIdsSchema,
});
export type AdminChapterBatchDeleteBody = z.infer<typeof AdminChapterBatchDeleteBodySchema>;

export const AdminChapterBatchDeleteOutputSchema = AdminWorkChapterSyncSchema.extend({
  deletedCount: z.number().int().nonnegative(),
});
export type AdminChapterBatchDeleteOutput = z.infer<typeof AdminChapterBatchDeleteOutputSchema>;

export const AdminChapterUpdateNovelIndexBodySchema = z.object({
  blocks: NovelIndexSchema,
});
export type AdminChapterUpdateNovelIndexBody = z.infer<
  typeof AdminChapterUpdateNovelIndexBodySchema
>;

export const AdminChapterUpdateNovelIndexOutputSchema = z.object({
  chapterId: PositiveIntIdSchema,
  wordCount: z.number().int().nonnegative(),
  productId: PositiveIntIdSchema,
});
export type AdminChapterUpdateNovelIndexOutput = z.infer<
  typeof AdminChapterUpdateNovelIndexOutputSchema
>;

const list = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/works/{workId}/chapters',
      inputStructure: 'detailed',
      summary: '查询单作品全部后台章节列表',
      tags: ['Admin / Chapters'],
    }),
  )
  .input(
    z.object({
      params: AdminChapterWorkIdParamsSchema,
      query: AdminChapterListQuerySchema,
    }),
  )
  .output(AdminChapterListOutputSchema);

const preview = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/chapters/{id}/preview',
      inputStructure: 'detailed',
      summary: '获取后台章节核验预览内容',
      tags: ['Admin / Chapters'],
    }),
  )
  .errors({
    RESOURCE_NOT_READY: DOMAIN_ERRORS.RESOURCE_NOT_READY,
  })
  .input(
    z.object({
      params: AdminChapterIdParamsSchema,
    }),
  )
  .output(AdminChapterPreviewOutputSchema);

const update = adminBase
  .meta(
    openapi({
      method: 'PATCH',
      path: '/admin/chapters/{id}',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '更新章节标题',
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

const reorder = adminBase
  .meta(
    openapi({
      method: 'PUT',
      path: '/admin/works/{workId}/chapters/reorder',
      inputStructure: 'detailed',
      successStatus: 204,
      summary: '批量重排单作品章节顺序',
      tags: ['Admin / Chapters'],
    }),
    bodyLimit({ maxBytes: 64 * 1024 }),
  )
  .errors({
    CHAPTER_ORDER_STALE: DOMAIN_ERRORS.CHAPTER_ORDER_STALE,
  })
  .input(
    z.object({
      params: AdminChapterWorkIdParamsSchema,
      body: AdminChapterReorderBodySchema,
    }),
  )
  .output(z.void());

const batchUpdateStatus = adminBase
  .meta(
    openapi({
      method: 'PATCH',
      path: '/admin/works/{workId}/chapters/status',
      inputStructure: 'detailed',
      summary: '单话或批量发布与下架章节',
      tags: ['Admin / Chapters'],
    }),
  )
  .errors({
    RESOURCE_NOT_READY: DOMAIN_ERRORS.RESOURCE_NOT_READY,
  })
  .input(
    z.object({
      params: AdminChapterWorkIdParamsSchema,
      body: AdminChapterBatchStatusBodySchema,
    }),
  )
  .output(AdminChapterStatusMutationOutputSchema);

const publishAll = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/works/{workId}/chapters/publish-all',
      inputStructure: 'detailed',
      summary: '一键发布作品下全部可发布草稿章节',
      tags: ['Admin / Chapters'],
    }),
  )
  .input(
    z.object({
      params: AdminChapterWorkIdParamsSchema,
      body: AdminChapterPublishAllBodySchema.default({}),
    }),
  )
  .output(AdminChapterStatusMutationOutputSchema);

const batchDelete = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/works/{workId}/chapters/batch-delete',
      inputStructure: 'detailed',
      summary: '单话或批量软删章节并释放产物资源',
      tags: ['Admin / Chapters'],
    }),
  )
  .input(
    z.object({
      params: AdminChapterWorkIdParamsSchema,
      body: AdminChapterBatchDeleteBodySchema,
    }),
  )
  .output(AdminChapterBatchDeleteOutputSchema);

const updateNovelIndex = adminBase
  .meta(
    openapi({
      method: 'PUT',
      path: '/admin/chapters/{id}/novel-index',
      inputStructure: 'detailed',
      summary: '写时复制在线更新已入库小说章节正文索引',
      tags: ['Admin / Chapters'],
    }),
    bodyLimit({ maxBytes: NOVEL_INDEX_MAX_BYTES }),
  )
  .errors({
    RESOURCE_NOT_READY: DOMAIN_ERRORS.RESOURCE_NOT_READY,
    UPLOAD_STATE_CONFLICT: DOMAIN_ERRORS.UPLOAD_STATE_CONFLICT,
    UPLOAD_PRODUCT_INVALID: DOMAIN_ERRORS.UPLOAD_PRODUCT_INVALID,
  })
  .input(
    z.object({
      params: AdminChapterIdParamsSchema,
      body: AdminChapterUpdateNovelIndexBodySchema,
    }),
  )
  .output(AdminChapterUpdateNovelIndexOutputSchema);

export const adminChaptersContract = {
  list,
  preview,
  update,
  reorder,
  batchUpdateStatus,
  publishAll,
  batchDelete,
  updateNovelIndex,
};
