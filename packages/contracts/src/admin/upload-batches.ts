import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import {
  ContentTypeSchema,
  FILE_EXT_PATTERN,
  IsoDateTimeSchema,
  MANGA_ALLOWED_EXTS,
  NOVEL_INDEX_FILENAME,
  NOVEL_INDEX_MAX_BYTES,
  PositiveIntIdSchema,
  UPLOAD_FILE_NAME_PATTERN,
  UPLOAD_IDENTIFIER_PATTERN,
  UPLOAD_LIMITS,
  UploadBatchStatusSchema,
} from '../common/index.ts';
import { DOMAIN_ERRORS } from '../errors.ts';

const JSON_EXT_PATTERN = /\.json$/i;

// TODO(upload-engine, Slice 7): 过渡再导出以兼容旧上传消费方，待 Slice 7 删除本文件一并退场
export { FILE_EXT_PATTERN };

export const UploadIdentifierSchema = z.string().regex(UPLOAD_IDENTIFIER_PATTERN, '上传标识无效');

export const UploadFileSchema = z.object({
  name: z
    .string()
    .max(UPLOAD_LIMITS.MAX_STORAGE_FILE_NAME_LENGTH)
    .regex(UPLOAD_FILE_NAME_PATTERN, '文件名无效'),
  size: z.number().int().positive().max(UPLOAD_LIMITS.MAX_FILE_BYTES, '单文件不能超过50MB'),
});
export type UploadManifestFile = z.infer<typeof UploadFileSchema>;

export const UploadManifestFilesSchema = z.array(UploadFileSchema);

export const AdminUploadBatchChapterInputSchema = z.object({
  clientId: UploadIdentifierSchema,
  title: z.string().trim().min(1).max(UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH),
  chapterId: PositiveIntIdSchema.optional(),
  files: z.array(UploadFileSchema).min(1).max(UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER),
});

export const AdminUploadBatchCreateBodySchema = z
  .object({
    requestId: UploadIdentifierSchema,
    workId: PositiveIntIdSchema,
    contentType: ContentTypeSchema,
    chapters: z
      .array(AdminUploadBatchChapterInputSchema)
      .min(1)
      .max(UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT),
  })
  .superRefine((data, ctx) => {
    const titles = new Set<string>();
    const ids = new Set<string>();
    const targets = new Set<number>();
    let totalBytes = 0;
    let totalFiles = 0;

    data.chapters.forEach((chapter, index) => {
      const error = (message: string) => {
        ctx.addIssue({ code: 'custom', path: ['chapters', index], message });
      };

      if (titles.has(chapter.title) || ids.has(chapter.clientId)) {
        error('章节标题或标识重复');
      }
      titles.add(chapter.title);
      ids.add(chapter.clientId);

      if (chapter.chapterId !== undefined) {
        if (targets.has(chapter.chapterId)) {
          error('不能重复替换同一章节');
        }
        targets.add(chapter.chapterId);
      }

      const stems = new Set<string>();
      chapter.files.forEach((file, fileIndex) => {
        if (file.name === NOVEL_INDEX_FILENAME && file.size > NOVEL_INDEX_MAX_BYTES) {
          error('小说索引不能超过10MB');
        }
        totalBytes += file.size;
        totalFiles += 1;

        const stem = file.name.replace(FILE_EXT_PATTERN, '').toLowerCase();
        if (stems.has(stem)) {
          error('文件标识重复');
        }
        stems.add(stem);

        if (
          data.contentType === 'Manga' &&
          !MANGA_ALLOWED_EXTS.some(
            (ext) =>
              file.name ===
              `${String(fileIndex + 1).padStart(UPLOAD_LIMITS.MANGA_PAGE_PAD_LENGTH, '0')}.${ext}`,
          )
        ) {
          error('漫画文件必须按页序连续命名');
        }

        if (
          data.contentType === 'Novel' &&
          JSON_EXT_PATTERN.test(file.name) &&
          file.name !== NOVEL_INDEX_FILENAME
        ) {
          error(`小说只允许 ${NOVEL_INDEX_FILENAME} 索引`);
        }
      });

      if (
        data.contentType === 'Novel' &&
        !chapter.files.some((file) => file.name === NOVEL_INDEX_FILENAME)
      ) {
        error(`小说缺少 ${NOVEL_INDEX_FILENAME}`);
      }
    });

    if (totalBytes > UPLOAD_LIMITS.MAX_BATCH_BYTES || totalFiles > UPLOAD_LIMITS.MAX_BATCH_FILES) {
      ctx.addIssue({
        code: 'custom',
        message: '单批次不能超过2GB或10000个文件',
      });
    }
  });
export type AdminUploadBatchCreateBody = z.infer<typeof AdminUploadBatchCreateBodySchema>;

export const AdminUploadBatchCreateOutputSchema = z.object({
  id: z.uuid(),
});
export type AdminUploadBatchCreateOutput = z.infer<typeof AdminUploadBatchCreateOutputSchema>;

export const AdminUploadBatchIdParamsSchema = z.object({
  id: z.uuid(),
});
export type AdminUploadBatchIdParams = z.infer<typeof AdminUploadBatchIdParamsSchema>;

export const AdminUploadBatchGetQuerySchema = z
  .object({
    chapter: UploadIdentifierSchema.optional(),
  })
  .strict();
export type AdminUploadBatchGetQuery = z.infer<typeof AdminUploadBatchGetQuerySchema>;

export const AdminUploadFileViewSchema = UploadFileSchema.extend({
  uploaded: z.boolean(),
  url: z.string().nullable(),
});
export type AdminUploadFileView = z.infer<typeof AdminUploadFileViewSchema>;

export const AdminUploadBatchChapterViewSchema = z.object({
  clientId: z.string().min(1),
  title: z.string(),
  sortOrder: z.number().int().positive(),
  targetChapterId: PositiveIntIdSchema.nullable(),
  chapterId: PositiveIntIdSchema.nullable(),
  files: z.array(AdminUploadFileViewSchema),
});
export type AdminUploadBatchChapterView = z.infer<typeof AdminUploadBatchChapterViewSchema>;

export const AdminUploadBatchViewSchema = z.object({
  id: z.uuid(),
  workId: PositiveIntIdSchema,
  contentType: ContentTypeSchema,
  status: UploadBatchStatusSchema,
  expiresAt: IsoDateTimeSchema,
  chapters: z.array(AdminUploadBatchChapterViewSchema),
});
export type AdminUploadBatchView = z.infer<typeof AdminUploadBatchViewSchema>;

export const AdminUploadBatchChapterParamsSchema = z.object({
  id: z.uuid(),
  clientId: UploadIdentifierSchema,
});
export type AdminUploadBatchChapterParams = z.infer<typeof AdminUploadBatchChapterParamsSchema>;

export const AdminUploadBatchCompleteOutputSchema = z.object({
  chapterId: PositiveIntIdSchema,
  pageCount: z.number().int().nonnegative().nullable(),
  wordCount: z.number().int().nonnegative().nullable(),
});
export type AdminUploadBatchCompleteOutput = z.infer<typeof AdminUploadBatchCompleteOutputSchema>;

export const AdminUploadBatchCancelBodySchema = z.object({
  workId: PositiveIntIdSchema,
  requestId: UploadIdentifierSchema,
});
export type AdminUploadBatchCancelBody = z.infer<typeof AdminUploadBatchCancelBodySchema>;

export const AdminUploadBatchCancelOutputSchema = z.object({
  cancelled: z.boolean(),
});
export type AdminUploadBatchCancelOutput = z.infer<typeof AdminUploadBatchCancelOutputSchema>;

const create = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/upload-batches',
      inputStructure: 'detailed',
      successStatus: 201,
      summary: '创建或幂等复用章节批量直传批次',
      tags: ['Admin / Uploads'],
    }),
    bodyLimit({ maxBytes: 2 * 1024 * 1024 }),
  )
  .errors({
    REQUEST_ID_CONFLICT: DOMAIN_ERRORS.REQUEST_ID_CONFLICT,
    CHAPTER_TITLE_CONFLICT: DOMAIN_ERRORS.CHAPTER_TITLE_CONFLICT,
    CHAPTER_UPLOADING: DOMAIN_ERRORS.CHAPTER_UPLOADING,
  })
  .input(
    z.object({
      body: AdminUploadBatchCreateBodySchema,
    }),
  )
  .output(AdminUploadBatchCreateOutputSchema);

const get = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/upload-batches/{id}',
      inputStructure: 'detailed',
      summary: '查询上传批次进度并签发未上传文件的直传链接',
      tags: ['Admin / Uploads'],
    }),
  )
  .errors({
    UPLOAD_BATCH_EXPIRED: DOMAIN_ERRORS.UPLOAD_BATCH_EXPIRED,
  })
  .input(
    z.object({
      params: AdminUploadBatchIdParamsSchema,
      query: AdminUploadBatchGetQuerySchema,
    }),
  )
  .output(AdminUploadBatchViewSchema);

const completeChapter = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/upload-batches/{id}/chapters/{clientId}/complete',
      inputStructure: 'detailed',
      summary: '校验并转正单个上传章节为正式章节内容',
      tags: ['Admin / Uploads'],
    }),
  )
  .errors({
    UPLOAD_BATCH_EXPIRED: DOMAIN_ERRORS.UPLOAD_BATCH_EXPIRED,
    CHAPTER_TITLE_CONFLICT: DOMAIN_ERRORS.CHAPTER_TITLE_CONFLICT,
    UPLOAD_STATE_CONFLICT: DOMAIN_ERRORS.UPLOAD_STATE_CONFLICT,
    UPLOAD_PRODUCT_INVALID: DOMAIN_ERRORS.UPLOAD_PRODUCT_INVALID,
  })
  .input(
    z.object({
      params: AdminUploadBatchChapterParamsSchema,
    }),
  )
  .output(AdminUploadBatchCompleteOutputSchema);

const cancel = adminBase
  .meta(
    openapi({
      method: 'POST',
      path: '/admin/upload-batches/cancel',
      inputStructure: 'detailed',
      summary: '取消未完成上传批次并释放章节预留',
      tags: ['Admin / Uploads'],
    }),
  )
  .input(
    z.object({
      body: AdminUploadBatchCancelBodySchema,
    }),
  )
  .output(AdminUploadBatchCancelOutputSchema);

export const adminUploadBatchesContract = {
  create,
  get,
  completeChapter,
  cancel,
};
