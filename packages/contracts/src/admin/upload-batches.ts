import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import {
  ContentTypeSchema,
  PositiveIntIdSchema,
  UploadBatchStatusSchema,
} from '../common/index.ts';
import { DOMAIN_ERRORS } from '../errors.ts';

const UPLOAD_IDENTIFIER_PATTERN = /^[\w-]{1,80}$/;
const UPLOAD_FILE_NAME_PATTERN = /^[\w-]+\.(webp|png|jpg|jpeg|gif|bmp|avif|json)$/i;
export const FILE_EXT_PATTERN = /\.[^.]+$/;
export const NOVEL_INDEX_MAX_BYTES = 10 * 1024 * 1024;
const JSON_EXT_PATTERN = /\.json$/i;
const NOVEL_IMAGE_NAME_PATTERN = /^[\w-]+$/;
const MANGA_ALLOWED_EXTS = ['webp', 'png', 'jpg', 'jpeg', 'bmp', 'avif'] as const;

export const UploadIdentifierSchema = z.string().regex(UPLOAD_IDENTIFIER_PATTERN, '上传标识无效');

export const UploadFileSchema = z.object({
  name: z.string().max(128).regex(UPLOAD_FILE_NAME_PATTERN, '文件名无效'),
  size: z
    .number()
    .int()
    .positive()
    .max(50 * 1024 * 1024, '单文件不能超过50MB'),
});
export type UploadManifestFile = z.infer<typeof UploadFileSchema>;

export const UploadManifestFilesSchema = z.array(UploadFileSchema);

export const NovelIndexSchema = z
  .array(
    z.discriminatedUnion('type', [
      z.object({
        type: z.literal('text'),
        content: z.string().max(2_000_000),
      }),
      z.object({
        type: z.literal('img'),
        url: z.string().regex(NOVEL_IMAGE_NAME_PATTERN),
      }),
    ]),
  )
  .min(1)
  .max(100_000);
export type NovelIndexBlock = z.infer<typeof NovelIndexSchema>[number];

export const AdminUploadBatchChapterInputSchema = z.object({
  clientId: UploadIdentifierSchema,
  title: z.string().trim().min(1).max(128),
  chapterId: PositiveIntIdSchema.optional(),
  files: z.array(UploadFileSchema).min(1).max(1000),
});

export const AdminUploadBatchCreateBodySchema = z
  .object({
    requestId: UploadIdentifierSchema,
    workId: PositiveIntIdSchema,
    contentType: ContentTypeSchema,
    chapters: z.array(AdminUploadBatchChapterInputSchema).min(1).max(100),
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
        if (file.name === 'index.json' && file.size > NOVEL_INDEX_MAX_BYTES) {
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
            (ext) => file.name === `${String(fileIndex + 1).padStart(6, '0')}.${ext}`,
          )
        ) {
          error('漫画文件必须按页序连续命名');
        }

        if (
          data.contentType === 'Novel' &&
          JSON_EXT_PATTERN.test(file.name) &&
          file.name !== 'index.json'
        ) {
          error('小说只允许 index.json 索引');
        }
      });

      if (
        data.contentType === 'Novel' &&
        !chapter.files.some((file) => file.name === 'index.json')
      ) {
        error('小说缺少 index.json');
      }
    });

    if (totalBytes > 2 * 1024 ** 3 - 1 || totalFiles > 10_000) {
      ctx.addIssue({
        code: 'custom',
        message: '单批次不能超过2GB或10000个文件',
      });
    }
  });
export type AdminUploadBatchCreateBody = z.infer<typeof AdminUploadBatchCreateBodySchema>;

export const AdminUploadBatchCreateOutputSchema = z.object({
  id: z.string().min(1),
});
export type AdminUploadBatchCreateOutput = z.infer<typeof AdminUploadBatchCreateOutputSchema>;

export const AdminUploadBatchIdParamsSchema = z.object({
  id: UploadIdentifierSchema,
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
  chapterId: PositiveIntIdSchema.nullable(),
  files: z.array(AdminUploadFileViewSchema),
});
export type AdminUploadBatchChapterView = z.infer<typeof AdminUploadBatchChapterViewSchema>;

export const AdminUploadBatchViewSchema = z.object({
  id: z.string().min(1),
  status: UploadBatchStatusSchema,
  chapters: z.array(AdminUploadBatchChapterViewSchema),
});
export type AdminUploadBatchView = z.infer<typeof AdminUploadBatchViewSchema>;

export const AdminUploadBatchChapterParamsSchema = z.object({
  id: UploadIdentifierSchema,
  clientId: UploadIdentifierSchema,
});
export type AdminUploadBatchChapterParams = z.infer<typeof AdminUploadBatchChapterParamsSchema>;

export const AdminUploadBatchCompleteOutputSchema = z.object({
  chapterId: PositiveIntIdSchema,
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
