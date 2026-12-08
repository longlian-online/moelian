import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import {
  ContentType,
  ContentTypeSchema,
  createPaginatedSchema,
  createPaginationQuerySchema,
  IsoDateTimeSchema,
  MANGA_ALLOWED_EXTS,
  MAX_INT32,
  NOVEL_IMAGE_NAME_PATTERN,
  NOVEL_INDEX_MAX_BYTES,
  NovelIndexBlockSchema,
  NovelIndexSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  PublishStatusSchema,
  QueryBooleanSchema,
  StagingFileEntrySchema,
  StagingFilesSchema,
  StagingUnitStatusSchema,
  SuggestedWorkMetaSchema,
  UPLOAD_IDENTIFIER_PATTERN,
  UPLOAD_LIMITS,
  UPLOAD_RAW_NAME_MAX_LENGTH,
  validateStagingManifest,
} from '../common/index.ts';
import type { ManifestValidationIssue, ManifestValidationIssueCode } from '../common/index.ts';
import { DOMAIN_ERRORS } from '../errors.ts';
import { AdminWorkChapterSyncSchema } from './chapters.ts';

const STAGING_UNIT_CREATE_MAX_BYTES = 2 * 1024 * 1024;

const MANIFEST_ISSUE_FIELD_BY_CODE: Readonly<
  Record<ManifestValidationIssueCode, 'fileId' | 'size' | 'kept' | 'storageName' | null>
> = {
  EMPTY_FILES: null,
  TOO_MANY_FILES: null,
  INVALID_ENTRY: null,
  NO_KEPT_FILES: null,
  MISSING_NOVEL_INDEX: null,
  DUPLICATE_FILE_ID: 'fileId',
  NOVEL_INDEX_TOO_LARGE: 'size',
  NOVEL_INDEX_NOT_KEPT: 'kept',
  DUPLICATE_STORAGE_NAME: 'storageName',
  DUPLICATE_FILE_STEM: 'storageName',
  DISALLOWED_EXTENSION: 'storageName',
  EXTRA_JSON_FILE: 'storageName',
};

const resolveManifestIssuePath = (issue: ManifestValidationIssue): Array<string | number> => {
  if (issue.index === undefined) {
    return ['files'];
  }
  const field = MANIFEST_ISSUE_FIELD_BY_CODE[issue.code];
  return field === null ? ['files', issue.index] : ['files', issue.index, field];
};

export const StagingUnitIdParamsSchema = z.object({
  id: z.uuid(),
});
export type StagingUnitIdParams = z.infer<typeof StagingUnitIdParamsSchema>;

export const StagingUnitVersionSchema = z.number().int().positive();

export const StagingUnitTitleSchema = z
  .string()
  .trim()
  .min(1, '标题不能为空')
  .max(
    UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH,
    `标题最多${UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH}个字符`,
  );

export const StagingUnitFileUploadSlotSchema = StagingFileEntrySchema.pick({
  fileId: true,
  storageName: true,
  size: true,
}).extend({
  uploaded: z.boolean(),
  url: z.string().nullable(),
});
export type StagingUnitFileUploadSlot = z.infer<typeof StagingUnitFileUploadSlotSchema>;

export const StagingUnitFileDetailSchema = StagingFileEntrySchema.extend({
  uploaded: z.boolean(),
  uploadUrl: z.string().nullable(),
  previewUrl: z.string().nullable(),
});
export type StagingUnitFileDetail = z.infer<typeof StagingUnitFileDetailSchema>;

export const StagingFilePatchItemSchema = StagingFileEntrySchema.pick({
  fileId: true,
  kept: true,
});
export type StagingFilePatchItem = z.infer<typeof StagingFilePatchItemSchema>;

export const AdminStagingUnitCreateBodySchema = z
  .object({
    requestId: z.string().regex(UPLOAD_IDENTIFIER_PATTERN, '上传标识无效'),
    batchKey: z.uuid().optional(),
    sourceBundleName: z.string().trim().min(1).max(UPLOAD_RAW_NAME_MAX_LENGTH).optional(),
    contentType: ContentTypeSchema,
    workId: PositiveIntIdSchema.optional(),
    targetChapterId: PositiveIntIdSchema.optional(),
    title: StagingUnitTitleSchema,
    sortHint: z.number().int().min(0).max(MAX_INT32).default(0),
    suggestedMeta: SuggestedWorkMetaSchema.optional(),
    files: StagingFilesSchema,
  })
  .superRefine((data, ctx) => {
    if (data.targetChapterId !== undefined && data.workId === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['targetChapterId'],
        message: '指定替换目标章节时必须同时提供作品 ID',
      });
    }

    const validation = validateStagingManifest(data.contentType, data.files, { requireKept: true });
    for (const issue of validation.issues) {
      ctx.addIssue({
        code: 'custom',
        path: resolveManifestIssuePath(issue),
        message: issue.message,
      });
    }
  });
export type AdminStagingUnitCreateBody = z.infer<typeof AdminStagingUnitCreateBodySchema>;

export const AdminStagingUnitCreateOutputSchema = z.object({
  id: z.uuid(),
  status: StagingUnitStatusSchema,
  version: StagingUnitVersionSchema,
  expiresAt: IsoDateTimeSchema,
  files: z.array(StagingUnitFileUploadSlotSchema),
});
export type AdminStagingUnitCreateOutput = z.infer<typeof AdminStagingUnitCreateOutputSchema>;

export const AdminStagingUnitListQuerySchema = createPaginationQuerySchema({
  defaultPage: 1,
  defaultLimit: 50,
  maxLimit: 100,
})
  .extend({
    status: StagingUnitStatusSchema.optional(),
    contentType: ContentTypeSchema.optional(),
    workId: PositiveIntIdParamSchema.optional(),
    unboundOnly: QueryBooleanSchema.optional(),
    uploaderId: PositiveIntIdParamSchema.optional(),
    batchKey: z.uuid().optional(),
    q: z.string().trim().min(1).max(UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH).optional(),
  })
  .strict();
export type AdminStagingUnitListQuery = z.infer<typeof AdminStagingUnitListQuerySchema>;

const AdminStagingUnitSummaryBaseSchema = z.object({
  id: z.uuid(),
  batchKey: z.uuid().nullable(),
  sourceBundleName: z.string().nullable(),
  uploaderId: PositiveIntIdSchema,
  uploaderName: z.string(),
  contentType: ContentTypeSchema,
  status: StagingUnitStatusSchema,
  workId: PositiveIntIdSchema.nullable(),
  workTitle: z.string().nullable(),
  targetChapterId: PositiveIntIdSchema.nullable(),
  promotedChapterId: PositiveIntIdSchema.nullable(),
  title: z.string(),
  sortHint: z.number().int().nonnegative(),
  suggestedMeta: SuggestedWorkMetaSchema.nullable(),
  fileCount: z.number().int().nonnegative(),
  keptCount: z.number().int().nonnegative(),
  // 仅统计仍保留（kept: true）的疑似尾页数
  flaggedCount: z.number().int().nonnegative(),
  totalSize: z.number().int().nonnegative(),
  pageCount: z.number().int().nonnegative().nullable(),
  wordCount: z.number().int().nonnegative().nullable(),
  version: StagingUnitVersionSchema,
  expiresAt: IsoDateTimeSchema,
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});

export const AdminStagingUnitListItemSchema = AdminStagingUnitSummaryBaseSchema.extend({
  previewUrl: z.string().nullable(),
});
export type AdminStagingUnitListItem = z.infer<typeof AdminStagingUnitListItemSchema>;

export const AdminStagingUnitListOutputSchema = createPaginatedSchema(
  AdminStagingUnitListItemSchema,
);
export type AdminStagingUnitListOutput = z.infer<typeof AdminStagingUnitListOutputSchema>;

export const AdminStagingUnitDetailSchema = AdminStagingUnitSummaryBaseSchema.extend({
  requestId: z.string(),
  files: z.array(StagingUnitFileDetailSchema),
  novelBlocks: z.array(NovelIndexBlockSchema).nullable(),
  novelImageUrls: z
    .record(z.string().regex(NOVEL_IMAGE_NAME_PATTERN), z.string().min(1))
    .nullable(),
});
export type AdminStagingUnitDetail = z.infer<typeof AdminStagingUnitDetailSchema>;

export const AdminStagingUnitSealOutputSchema = z.object({
  id: z.uuid(),
  status: StagingUnitStatusSchema,
  version: StagingUnitVersionSchema,
  pageCount: z.number().int().nonnegative().nullable(),
  wordCount: z.number().int().nonnegative().nullable(),
  expiresAt: IsoDateTimeSchema,
});
export type AdminStagingUnitSealOutput = z.infer<typeof AdminStagingUnitSealOutputSchema>;

export const AdminStagingUnitUpdateBodySchema = z
  .object({
    version: StagingUnitVersionSchema,
    title: StagingUnitTitleSchema.optional(),
    workId: PositiveIntIdSchema.nullable().optional(),
    files: z
      .array(StagingFilePatchItemSchema)
      .min(1)
      .max(UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER)
      .refine(
        (items) => new Set(items.map((item) => item.fileId)).size === items.length,
        '文件标识不能重复',
      )
      .optional(),
  })
  .refine(
    (body) => body.title !== undefined || body.workId !== undefined || body.files !== undefined,
    '至少需要更新一项内容',
  );
export type AdminStagingUnitUpdateBody = z.infer<typeof AdminStagingUnitUpdateBodySchema>;

export const AdminStagingUnitUpdateOutputSchema = z.object({
  id: z.uuid(),
  status: StagingUnitStatusSchema,
  version: StagingUnitVersionSchema,
  workId: PositiveIntIdSchema.nullable(),
  title: z.string(),
  pageCount: z.number().int().nonnegative().nullable(),
  wordCount: z.number().int().nonnegative().nullable(),
  updatedAt: IsoDateTimeSchema,
});
export type AdminStagingUnitUpdateOutput = z.infer<typeof AdminStagingUnitUpdateOutputSchema>;

export const StagingAppendFileRequestSchema = z.object({
  ext: z.enum(MANGA_ALLOWED_EXTS),
  size: StagingFileEntrySchema.shape.size,
});
export type StagingAppendFileRequest = z.infer<typeof StagingAppendFileRequestSchema>;

export const AdminStagingUnitPresignAppendFilesBodySchema = z.object({
  version: StagingUnitVersionSchema,
  files: z
    .array(StagingAppendFileRequestSchema)
    .min(1, '请至少上传 1 张图片')
    .max(UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER),
});
export type AdminStagingUnitPresignAppendFilesBody = z.infer<
  typeof AdminStagingUnitPresignAppendFilesBodySchema
>;

export const AdminStagingUnitPresignAppendFilesOutputSchema = z.object({
  id: z.uuid(),
  version: StagingUnitVersionSchema,
  files: z.array(StagingUnitFileUploadSlotSchema),
});
export type AdminStagingUnitPresignAppendFilesOutput = z.infer<
  typeof AdminStagingUnitPresignAppendFilesOutputSchema
>;

export const AdminStagingUnitCommitAppendFilesBodySchema = z
  .object({
    version: StagingUnitVersionSchema,
    files: StagingFilesSchema,
  })
  .superRefine((data, ctx) => {
    const validation = validateStagingManifest(ContentType.Manga, data.files, {
      requireKept: false,
    });
    for (const issue of validation.issues) {
      ctx.addIssue({
        code: 'custom',
        path: resolveManifestIssuePath(issue),
        message: issue.message,
      });
    }
  });
export type AdminStagingUnitCommitAppendFilesBody = z.infer<
  typeof AdminStagingUnitCommitAppendFilesBodySchema
>;

export const AdminStagingUnitCommitAppendFilesOutputSchema = z.object({
  id: z.uuid(),
  status: StagingUnitStatusSchema,
  version: StagingUnitVersionSchema,
  pageCount: z.number().int().nonnegative(),
  appendedFiles: z.array(StagingUnitFileDetailSchema),
  updatedAt: IsoDateTimeSchema,
});
export type AdminStagingUnitCommitAppendFilesOutput = z.infer<
  typeof AdminStagingUnitCommitAppendFilesOutputSchema
>;

export const AdminStagingUnitUpdateNovelIndexBodySchema = z.object({
  version: StagingUnitVersionSchema,
  blocks: NovelIndexSchema,
});
export type AdminStagingUnitUpdateNovelIndexBody = z.infer<
  typeof AdminStagingUnitUpdateNovelIndexBodySchema
>;

export const AdminStagingUnitUpdateNovelIndexOutputSchema = z.object({
  id: z.uuid(),
  version: StagingUnitVersionSchema,
  wordCount: z.number().int().nonnegative(),
  updatedAt: IsoDateTimeSchema,
});
export type AdminStagingUnitUpdateNovelIndexOutput = z.infer<
  typeof AdminStagingUnitUpdateNovelIndexOutputSchema
>;

export const AdminStagingUnitPromoteBodySchema = z.object({
  version: StagingUnitVersionSchema,
  workId: PositiveIntIdSchema,
  title: StagingUnitTitleSchema.optional(),
  targetChapterId: PositiveIntIdSchema.nullable().optional(),
  autoPublish: z.boolean().default(false),
  publishWork: z.boolean().default(false),
});
export type AdminStagingUnitPromoteBody = z.infer<typeof AdminStagingUnitPromoteBodySchema>;

export const AdminStagingUnitPromoteOutputSchema = AdminWorkChapterSyncSchema.extend({
  unitId: z.uuid(),
  chapterId: PositiveIntIdSchema,
  workId: PositiveIntIdSchema,
  title: z.string(),
  pageCount: z.number().int().nonnegative().nullable(),
  wordCount: z.number().int().nonnegative().nullable(),
  chapterStatus: PublishStatusSchema,
});
export type AdminStagingUnitPromoteOutput = z.infer<typeof AdminStagingUnitPromoteOutputSchema>;

export const AdminStagingUnitBatchPromoteItemSchema = z.object({
  id: z.uuid(),
  version: StagingUnitVersionSchema,
  title: StagingUnitTitleSchema.optional(),
});
export type AdminStagingUnitBatchPromoteItem = z.infer<
  typeof AdminStagingUnitBatchPromoteItemSchema
>;

export const AdminStagingUnitBatchPromoteBodySchema = z.object({
  workId: PositiveIntIdSchema,
  units: z
    .array(AdminStagingUnitBatchPromoteItemSchema)
    .min(1, '请至少选择一个暂存单元')
    .max(
      UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT,
      `单次最多批量转正 ${UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT} 话`,
    )
    .refine(
      (items) => new Set(items.map((item) => item.id)).size === items.length,
      '批量转正列表中不能包含重复暂存单元',
    ),
  autoPublish: z.boolean().default(false),
  publishWork: z.boolean().default(false),
});
export type AdminStagingUnitBatchPromoteBody = z.infer<
  typeof AdminStagingUnitBatchPromoteBodySchema
>;

export const AdminStagingUnitBatchPromoteResultItemSchema =
  AdminStagingUnitPromoteOutputSchema.pick({
    unitId: true,
    chapterId: true,
    title: true,
    pageCount: true,
    wordCount: true,
  });
export type AdminStagingUnitBatchPromoteResultItem = z.infer<
  typeof AdminStagingUnitBatchPromoteResultItemSchema
>;

export const AdminStagingUnitBatchPromoteOutputSchema = AdminWorkChapterSyncSchema.extend({
  workId: PositiveIntIdSchema,
  promoted: z.array(AdminStagingUnitBatchPromoteResultItemSchema),
});
export type AdminStagingUnitBatchPromoteOutput = z.infer<
  typeof AdminStagingUnitBatchPromoteOutputSchema
>;

export const AdminStagingUnitDiscardOutputSchema = z.object({
  id: z.uuid(),
  discarded: z.literal(true),
});
export type AdminStagingUnitDiscardOutput = z.infer<typeof AdminStagingUnitDiscardOutputSchema>;

const create = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/staging-units',
      inputStructure: 'detailed',
      successStatus: 201,
      summary: '创建或幂等复用暂存上传单元并获取直传链接',
      tags: ['Admin / Staging'],
    }),
    bodyLimit({ maxBytes: STAGING_UNIT_CREATE_MAX_BYTES }),
  )
  .errors({
    REQUEST_ID_CONFLICT: DOMAIN_ERRORS.REQUEST_ID_CONFLICT,
  })
  .input(
    z.object({
      body: AdminStagingUnitCreateBodySchema,
    }),
  )
  .output(AdminStagingUnitCreateOutputSchema);

const list = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/staging-units',
      inputStructure: 'detailed',
      summary: '分页查询共享暂存整理池列表',
      tags: ['Admin / Staging'],
    }),
  )
  .input(
    z.object({
      query: AdminStagingUnitListQuerySchema,
    }),
  )
  .output(AdminStagingUnitListOutputSchema);

const get = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/staging-units/{id}',
      inputStructure: 'detailed',
      summary: '查询暂存上传单元详情与直传或预览链接',
      tags: ['Admin / Staging'],
    }),
  )
  .errors({
    STAGING_UNIT_EXPIRED: DOMAIN_ERRORS.STAGING_UNIT_EXPIRED,
    UPLOAD_PRODUCT_INVALID: DOMAIN_ERRORS.UPLOAD_PRODUCT_INVALID,
  })
  .input(
    z.object({
      params: StagingUnitIdParamsSchema,
    }),
  )
  .output(AdminStagingUnitDetailSchema);

const seal = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/staging-units/{id}/seal',
      inputStructure: 'detailed',
      summary: '核验暂存对象完整性并封板进入就绪态',
      tags: ['Admin / Staging'],
    }),
  )
  .errors({
    STAGING_UNIT_EXPIRED: DOMAIN_ERRORS.STAGING_UNIT_EXPIRED,
    UPLOAD_STATE_CONFLICT: DOMAIN_ERRORS.UPLOAD_STATE_CONFLICT,
    UPLOAD_PRODUCT_INVALID: DOMAIN_ERRORS.UPLOAD_PRODUCT_INVALID,
  })
  .input(
    z.object({
      params: StagingUnitIdParamsSchema,
    }),
  )
  .output(AdminStagingUnitSealOutputSchema);

const update = adminBase
  .meta(
    openapi({
      method: 'PATCH',
      path: '/admin/staging-units/{id}',
      inputStructure: 'detailed',
      summary: '更新就绪态暂存单元标题、作品绑定或文件保留与顺序',
      tags: ['Admin / Staging'],
    }),
  )
  .errors({
    STAGING_UNIT_EXPIRED: DOMAIN_ERRORS.STAGING_UNIT_EXPIRED,
    UPLOAD_STATE_CONFLICT: DOMAIN_ERRORS.UPLOAD_STATE_CONFLICT,
  })
  .input(
    z.object({
      params: StagingUnitIdParamsSchema,
      body: AdminStagingUnitUpdateBodySchema,
    }),
  )
  .output(AdminStagingUnitUpdateOutputSchema);

const presignAppendFiles = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/staging-units/{id}/files/presign',
      inputStructure: 'detailed',
      summary: '为就绪态漫画暂存单元原地补页签发直传链接',
      tags: ['Admin / Staging'],
    }),
  )
  .errors({
    STAGING_UNIT_EXPIRED: DOMAIN_ERRORS.STAGING_UNIT_EXPIRED,
    UPLOAD_STATE_CONFLICT: DOMAIN_ERRORS.UPLOAD_STATE_CONFLICT,
  })
  .input(
    z.object({
      params: StagingUnitIdParamsSchema,
      body: AdminStagingUnitPresignAppendFilesBodySchema,
    }),
  )
  .output(AdminStagingUnitPresignAppendFilesOutputSchema);

const commitAppendFiles = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/staging-units/{id}/files/commit',
      inputStructure: 'detailed',
      summary: '核验补页对象并原子追加至就绪态漫画暂存单元',
      tags: ['Admin / Staging'],
    }),
    bodyLimit({ maxBytes: STAGING_UNIT_CREATE_MAX_BYTES }),
  )
  .errors({
    STAGING_UNIT_EXPIRED: DOMAIN_ERRORS.STAGING_UNIT_EXPIRED,
    UPLOAD_STATE_CONFLICT: DOMAIN_ERRORS.UPLOAD_STATE_CONFLICT,
    UPLOAD_PRODUCT_INVALID: DOMAIN_ERRORS.UPLOAD_PRODUCT_INVALID,
  })
  .input(
    z.object({
      params: StagingUnitIdParamsSchema,
      body: AdminStagingUnitCommitAppendFilesBodySchema,
    }),
  )
  .output(AdminStagingUnitCommitAppendFilesOutputSchema);

const updateNovelIndex = adminBase
  .meta(
    openapi({
      method: 'PUT',
      path: '/admin/staging-units/{id}/novel-index',
      inputStructure: 'detailed',
      summary: '在线覆写就绪态小说暂存单元正文索引',
      tags: ['Admin / Staging'],
    }),
    bodyLimit({ maxBytes: NOVEL_INDEX_MAX_BYTES }),
  )
  .errors({
    STAGING_UNIT_EXPIRED: DOMAIN_ERRORS.STAGING_UNIT_EXPIRED,
    UPLOAD_STATE_CONFLICT: DOMAIN_ERRORS.UPLOAD_STATE_CONFLICT,
    UPLOAD_PRODUCT_INVALID: DOMAIN_ERRORS.UPLOAD_PRODUCT_INVALID,
  })
  .input(
    z.object({
      params: StagingUnitIdParamsSchema,
      body: AdminStagingUnitUpdateNovelIndexBodySchema,
    }),
  )
  .output(AdminStagingUnitUpdateNovelIndexOutputSchema);

const promote = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/staging-units/{id}/promote',
      inputStructure: 'detailed',
      summary: '将就绪态暂存单元转正为正式章节',
      tags: ['Admin / Staging'],
    }),
  )
  .errors({
    STAGING_UNIT_EXPIRED: DOMAIN_ERRORS.STAGING_UNIT_EXPIRED,
    UPLOAD_STATE_CONFLICT: DOMAIN_ERRORS.UPLOAD_STATE_CONFLICT,
    UPLOAD_PRODUCT_INVALID: DOMAIN_ERRORS.UPLOAD_PRODUCT_INVALID,
    CHAPTER_TITLE_CONFLICT: DOMAIN_ERRORS.CHAPTER_TITLE_CONFLICT,
  })
  .input(
    z.object({
      params: StagingUnitIdParamsSchema,
      body: AdminStagingUnitPromoteBodySchema,
    }),
  )
  .output(AdminStagingUnitPromoteOutputSchema);

const batchPromote = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/staging-units/batch-promote',
      inputStructure: 'detailed',
      summary: '按序批量转正同作品的多个就绪态暂存单元',
      tags: ['Admin / Staging'],
    }),
  )
  .errors({
    STAGING_UNIT_EXPIRED: DOMAIN_ERRORS.STAGING_UNIT_EXPIRED,
    UPLOAD_STATE_CONFLICT: DOMAIN_ERRORS.UPLOAD_STATE_CONFLICT,
    UPLOAD_PRODUCT_INVALID: DOMAIN_ERRORS.UPLOAD_PRODUCT_INVALID,
    CHAPTER_TITLE_CONFLICT: DOMAIN_ERRORS.CHAPTER_TITLE_CONFLICT,
  })
  .input(
    z.object({
      body: AdminStagingUnitBatchPromoteBodySchema,
    }),
  )
  .output(AdminStagingUnitBatchPromoteOutputSchema);

const discard = adminBase
  .meta(
    openapi({
      method: 'DELETE',
      path: '/admin/staging-units/{id}',
      inputStructure: 'detailed',
      summary: '放弃未转正的暂存上传单元',
      tags: ['Admin / Staging'],
    }),
  )
  .errors({
    UPLOAD_STATE_CONFLICT: DOMAIN_ERRORS.UPLOAD_STATE_CONFLICT,
  })
  .input(
    z.object({
      params: StagingUnitIdParamsSchema,
    }),
  )
  .output(AdminStagingUnitDiscardOutputSchema);

export const adminStagingUnitsContract = {
  create,
  list,
  get,
  seal,
  update,
  presignAppendFiles,
  commitAppendFiles,
  updateNovelIndex,
  promote,
  batchPromote,
  discard,
};
