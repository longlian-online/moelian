import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import {
  ChapterUploadFileSchema,
  ChapterUploadFilesSchema,
  createPaginatedSchema,
  hasIncompleteImageDimensions,
  ImageDimensionValueSchema,
  INCOMPLETE_IMAGE_DIMENSIONS_MESSAGE,
  IsoDateTimeSchema,
  LengthTypeSchema,
  MangaPageDimensionValueSchema,
  NOVEL_IMAGE_NAME_PATTERN,
  NOVEL_INDEX_MAX_BYTES,
  NovelIndexSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  PublishStatusSchema,
  SortOrderSchema,
  UPLOAD_FILE_NAME_PATTERN,
  UPLOAD_LIMITS,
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

export const AdminChapterUploadParamsSchema = z.object({
  workId: PositiveIntIdParamSchema,
  resourceId: PositiveIntIdParamSchema,
});
export type AdminChapterUploadParams = z.infer<typeof AdminChapterUploadParamsSchema>;

export const AdminChapterTitleSchema = z
  .string()
  .trim()
  .min(1, '标题不能为空')
  .max(
    UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH,
    `标题最多${UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH}个字符`,
  );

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
    width: ImageDimensionValueSchema.optional(),
    height: ImageDimensionValueSchema.optional(),
  }),
]);
export type AdminChapterPreviewNovelBlock = z.infer<typeof AdminChapterPreviewNovelBlockSchema>;

export const AdminChapterPreviewMangaPageSchema = z.object({
  storageName: z.string().min(1).max(UPLOAD_LIMITS.MAX_STORAGE_FILE_NAME_LENGTH),
  url: z.string().min(1),
  // 可选以兼容滚动发布或 API 回退到旧版本期间的响应契约。
  thumbnailUrl: z.string().min(1).optional(),
  size: z.number().int().nonnegative(),
  width: MangaPageDimensionValueSchema.optional(),
  height: MangaPageDimensionValueSchema.optional(),
});
export type AdminChapterPreviewMangaPage = z.infer<typeof AdminChapterPreviewMangaPageSchema>;

export const AdminChapterPreviewOutputSchema = z.discriminatedUnion('contentType', [
  z.object({
    chapterId: PositiveIntIdSchema,
    workId: PositiveIntIdSchema,
    title: z.string(),
    contentType: z.literal('Manga'),
    productId: PositiveIntIdSchema,
    pageCount: z.number().int().nonnegative(),
    urls: z.array(z.string().min(1)),
    pages: z.array(AdminChapterPreviewMangaPageSchema),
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
  title: AdminChapterTitleSchema,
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
  // 可选以兼容滚动发布或 API 回退到旧版本期间的响应契约。
  lengthType: LengthTypeSchema.optional(),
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

export const AdminChapterInitMangaPagesUploadBodySchema = z.object({
  originalProductId: PositiveIntIdSchema,
  files: ChapterUploadFilesSchema.refine(
    (files) => new Set(files.map((file) => file.storageName.toLowerCase())).size === files.length,
    '待上传文件名不能重复',
  ),
});
export type AdminChapterInitMangaPagesUploadBody = z.infer<
  typeof AdminChapterInitMangaPagesUploadBodySchema
>;

export const AdminChapterMangaPageItemSchema = z.discriminatedUnion('source', [
  z.object({
    source: z.literal('existing'),
    storageName: z
      .string()
      .max(UPLOAD_LIMITS.MAX_STORAGE_FILE_NAME_LENGTH)
      .regex(UPLOAD_FILE_NAME_PATTERN, '存储文件名无效'),
  }),
  z.object({
    source: z.literal('uploaded'),
    storageName: z
      .string()
      .max(UPLOAD_LIMITS.MAX_STORAGE_FILE_NAME_LENGTH)
      .regex(UPLOAD_FILE_NAME_PATTERN, '存储文件名无效'),
    size: z
      .number()
      .int()
      .positive('文件大小必须大于 0')
      .max(UPLOAD_LIMITS.MAX_FILE_BYTES, '单文件不能超过50MB'),
    width: MangaPageDimensionValueSchema.optional(),
    height: MangaPageDimensionValueSchema.optional(),
  }),
]);
export type AdminChapterMangaPageItem = z.infer<typeof AdminChapterMangaPageItemSchema>;

export const AdminChapterUpdateMangaPagesBodySchema = z
  .object({
    originalProductId: PositiveIntIdSchema,
    resourceId: PositiveIntIdSchema.optional(),
    pages: z
      .array(AdminChapterMangaPageItemSchema)
      .min(1, '章节至少须保留 1 页有效图片')
      .max(
        UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER,
        `单章页数不能超过 ${UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER}`,
      ),
  })
  .superRefine((data, ctx) => {
    const hasUploaded = data.pages.some((page) => page.source === 'uploaded');
    if (hasUploaded && data.resourceId === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['resourceId'],
        message: '包含新增页面时必须提供上传会话 ID',
      });
    }
    if (!hasUploaded && data.resourceId !== undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['resourceId'],
        message: '未包含新增页面时不能指定上传会话 ID',
      });
    }
    for (let index = 0; index < data.pages.length; index += 1) {
      const page = data.pages[index];
      if (page?.source !== 'uploaded') continue;
      if (hasIncompleteImageDimensions(page)) {
        ctx.addIssue({
          code: 'custom',
          path: ['pages', index],
          message: INCOMPLETE_IMAGE_DIMENSIONS_MESSAGE,
        });
      }
    }
  });
export type AdminChapterUpdateMangaPagesBody = z.infer<
  typeof AdminChapterUpdateMangaPagesBodySchema
>;

export const AdminChapterUpdateMangaPagesOutputSchema = z.object({
  chapterId: PositiveIntIdSchema,
  pageCount: z.number().int().positive(),
  productId: PositiveIntIdSchema,
});
export type AdminChapterUpdateMangaPagesOutput = z.infer<
  typeof AdminChapterUpdateMangaPagesOutputSchema
>;

export const AdminChapterUploadInitBodySchema = z.object({
  targetChapterId: PositiveIntIdSchema.optional(),
  title: AdminChapterTitleSchema.optional(),
  files: ChapterUploadFilesSchema,
});
export type AdminChapterUploadInitBody = z.infer<typeof AdminChapterUploadInitBodySchema>;

export const AdminChapterUploadFileSlotSchema = ChapterUploadFileSchema.extend({
  url: z.string().min(1),
});
export type AdminChapterUploadFileSlot = z.infer<typeof AdminChapterUploadFileSlotSchema>;

export const AdminChapterInitMangaPagesUploadOutputSchema = z.object({
  resourceId: PositiveIntIdSchema,
  files: z.array(AdminChapterUploadFileSlotSchema),
});
export type AdminChapterInitMangaPagesUploadOutput = z.infer<
  typeof AdminChapterInitMangaPagesUploadOutputSchema
>;

export const AdminChapterUploadInitOutputSchema = z.object({
  resourceId: PositiveIntIdSchema,
  originalProductId: PositiveIntIdSchema.nullable(),
  files: z.array(AdminChapterUploadFileSlotSchema),
});
export type AdminChapterUploadInitOutput = z.infer<typeof AdminChapterUploadInitOutputSchema>;

export const AdminChapterUploadPresignBodySchema = z.object({
  storageNames: z
    .array(
      z
        .string()
        .max(UPLOAD_LIMITS.MAX_STORAGE_FILE_NAME_LENGTH)
        .regex(UPLOAD_FILE_NAME_PATTERN, '存储文件名无效'),
    )
    .min(1, '请至少指定一个待签发文件名')
    .max(
      UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER,
      `单次最多签发 ${UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER} 个文件`,
    )
    .refine(
      (names) => new Set(names.map((name) => name.toLowerCase())).size === names.length,
      '待签发文件名不能重复',
    ),
});
export type AdminChapterUploadPresignBody = z.infer<typeof AdminChapterUploadPresignBodySchema>;

export const AdminChapterUploadPresignedSlotSchema = z.object({
  storageName: z.string().min(1),
  url: z.string().min(1),
});
export type AdminChapterUploadPresignedSlot = z.infer<typeof AdminChapterUploadPresignedSlotSchema>;

export const AdminChapterUploadPresignOutputSchema = z.object({
  resourceId: PositiveIntIdSchema,
  files: z.array(AdminChapterUploadPresignedSlotSchema),
});
export type AdminChapterUploadPresignOutput = z.infer<typeof AdminChapterUploadPresignOutputSchema>;

export const AdminChapterUploadCommitBodySchema = z
  .object({
    title: AdminChapterTitleSchema.optional(),
    targetChapterId: PositiveIntIdSchema.optional(),
    originalProductId: PositiveIntIdSchema.nullable().optional(),
    files: ChapterUploadFilesSchema,
    autoPublish: z.boolean().default(false),
    publishWork: z.boolean().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.targetChapterId === undefined && data.title === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['title'],
        message: '新建章节必须提供章节标题',
      });
    }
    if (
      data.targetChapterId === undefined &&
      data.originalProductId !== undefined &&
      data.originalProductId !== null
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['originalProductId'],
        message: '非替换模式不能指定原产物 ID',
      });
    }
  });
export type AdminChapterUploadCommitBody = z.infer<typeof AdminChapterUploadCommitBodySchema>;

export const AdminChapterUploadCommitOutputSchema = AdminWorkChapterSyncSchema.extend({
  chapterId: PositiveIntIdSchema,
  workId: PositiveIntIdSchema,
  title: z.string(),
  pageCount: z.number().int().nonnegative().nullable(),
  wordCount: z.number().int().nonnegative().nullable(),
  chapterStatus: PublishStatusSchema,
});
export type AdminChapterUploadCommitOutput = z.infer<typeof AdminChapterUploadCommitOutputSchema>;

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

const initMangaPagesUpload = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/chapters/{id}/manga-pages/uploads',
      inputStructure: 'detailed',
      successStatus: 201,
      summary: '初始化单话漫画补页/单页替换会话并签发新增页上传链接',
      tags: ['Admin / Chapters'],
    }),
    bodyLimit({ maxBytes: 256 * 1024 }),
  )
  .errors({
    RESOURCE_NOT_READY: DOMAIN_ERRORS.RESOURCE_NOT_READY,
    UPLOAD_STATE_CONFLICT: DOMAIN_ERRORS.UPLOAD_STATE_CONFLICT,
  })
  .input(
    z.object({
      params: AdminChapterIdParamsSchema,
      body: AdminChapterInitMangaPagesUploadBodySchema,
    }),
  )
  .output(AdminChapterInitMangaPagesUploadOutputSchema);

const updateMangaPages = adminBase
  .meta(
    openapi({
      method: 'PUT',
      path: '/admin/chapters/{id}/manga-pages',
      inputStructure: 'detailed',
      summary: '写时复制在线整理已入库漫画章节画页（调序、删页、补页与单页替换）',
      tags: ['Admin / Chapters'],
    }),
    bodyLimit({ maxBytes: 512 * 1024 }),
  )
  .errors({
    RESOURCE_NOT_READY: DOMAIN_ERRORS.RESOURCE_NOT_READY,
    UPLOAD_STATE_CONFLICT: DOMAIN_ERRORS.UPLOAD_STATE_CONFLICT,
    UPLOAD_PRODUCT_INVALID: DOMAIN_ERRORS.UPLOAD_PRODUCT_INVALID,
  })
  .input(
    z.object({
      params: AdminChapterIdParamsSchema,
      body: AdminChapterUpdateMangaPagesBodySchema,
    }),
  )
  .output(AdminChapterUpdateMangaPagesOutputSchema);

const initUpload = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/works/{workId}/chapters/uploads',
      inputStructure: 'detailed',
      successStatus: 201,
      summary: '初始化单作品章节直传会话并签发预签名上传链接',
      tags: ['Admin / Chapters'],
    }),
    bodyLimit({ maxBytes: 512 * 1024 }),
  )
  .errors({
    CHAPTER_TITLE_CONFLICT: DOMAIN_ERRORS.CHAPTER_TITLE_CONFLICT,
  })
  .input(
    z.object({
      params: AdminChapterWorkIdParamsSchema,
      body: AdminChapterUploadInitBodySchema,
    }),
  )
  .output(AdminChapterUploadInitOutputSchema);

const presignUpload = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/works/{workId}/chapters/uploads/{resourceId}/presign',
      inputStructure: 'detailed',
      summary: '为进行中的章节直传会话续租并补签剩余文件上传链接',
      tags: ['Admin / Chapters'],
    }),
    bodyLimit({ maxBytes: 256 * 1024 }),
  )
  .errors({
    UPLOAD_STATE_CONFLICT: DOMAIN_ERRORS.UPLOAD_STATE_CONFLICT,
  })
  .input(
    z.object({
      params: AdminChapterUploadParamsSchema,
      body: AdminChapterUploadPresignBodySchema,
    }),
  )
  .output(AdminChapterUploadPresignOutputSchema);

const commitUpload = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/works/{workId}/chapters/uploads/{resourceId}/commit',
      inputStructure: 'detailed',
      summary: '核验章节直传产物并原子落库建章或替换章节',
      tags: ['Admin / Chapters'],
    }),
    bodyLimit({ maxBytes: 512 * 1024 }),
  )
  .errors({
    UPLOAD_STATE_CONFLICT: DOMAIN_ERRORS.UPLOAD_STATE_CONFLICT,
    UPLOAD_PRODUCT_INVALID: DOMAIN_ERRORS.UPLOAD_PRODUCT_INVALID,
    CHAPTER_TITLE_CONFLICT: DOMAIN_ERRORS.CHAPTER_TITLE_CONFLICT,
  })
  .input(
    z.object({
      params: AdminChapterUploadParamsSchema,
      body: AdminChapterUploadCommitBodySchema,
    }),
  )
  .output(AdminChapterUploadCommitOutputSchema);

export const adminChaptersContract = {
  list,
  preview,
  update,
  reorder,
  batchUpdateStatus,
  publishAll,
  batchDelete,
  updateNovelIndex,
  initMangaPagesUpload,
  updateMangaPages,
  initUpload,
  presignUpload,
  commitUpload,
};
