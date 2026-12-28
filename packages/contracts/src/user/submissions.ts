import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { userBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import {
  ChapterUploadFileSchema,
  ChapterUploadFilesSchema,
  ChapterUploadReceiptSchema,
  createPositiveIntParamSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  SINGLE_ASSET_ALLOWED_EXTS,
  UPLOAD_LIMITS,
} from '../common/index.ts';
import { DOMAIN_ERRORS } from '../errors.ts';
import {
  DashboardSchema,
  PreviewOutput,
  PreviewSchema,
  SubmissionCreateBodySchema,
  SubmissionEditBodySchema,
  SubmissionIdParamsSchema,
} from '../submissions.ts';

export type {
  Dashboard,
  Preview,
  PreviewBlocks,
  SubmissionCreateBody,
  SubmissionEditBody,
  SubmissionWork,
} from '../submissions.ts';

export const SubmissionCoverUploadBodySchema = z.object({
  ext: z
    .string()
    .trim()
    .transform((value) => value.toLowerCase())
    .pipe(z.enum(SINGLE_ASSET_ALLOWED_EXTS)),
  size: z.number().int().positive().max(UPLOAD_LIMITS.MAX_SINGLE_ASSET_BYTES),
});
export type SubmissionCoverUploadBody = z.infer<typeof SubmissionCoverUploadBodySchema>;

export const SubmissionCoverUploadOutputSchema = z.object({
  id: PositiveIntIdSchema,
  url: z.string().min(1),
});

export const SubmissionUploadInitBodySchema = z
  .object({
    targetChapterId: PositiveIntIdSchema.optional(),
    title: z.string().trim().min(1).max(UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH).optional(),
    files: ChapterUploadFilesSchema,
  })
  .strict();
export const SubmissionUploadPresignBodySchema = z
  .object({
    storageNames: z.array(z.string().max(UPLOAD_LIMITS.MAX_STORAGE_FILE_NAME_LENGTH)).min(1),
  })
  .strict();
export const SubmissionUploadCommitBodySchema = z
  .object({
    title: z.string().trim().min(1).max(UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH).optional(),
    targetChapterId: PositiveIntIdSchema.optional(),
    originalProductId: PositiveIntIdSchema.nullable().optional(),
    files: ChapterUploadFilesSchema,
  })
  .strict();

const readerQuery = z.object({
  page: createPositiveIntParamSchema(100000).optional(),
  search: z.string().trim().max(128).optional(),
  workId: PositiveIntIdParamSchema.optional(),
});
export type SubmissionReaderQuery = z.infer<typeof readerQuery>;
const workResult = z.object({ id: PositiveIntIdSchema });
const workParams = z.object({ workId: PositiveIntIdParamSchema });
const uploadParams = z.object({
  workId: PositiveIntIdParamSchema,
  resourceId: PositiveIntIdParamSchema,
});

export const userSubmissionsContract = {
  list: userBase
    .meta(
      openapi({
        method: 'GET',
        path: '/user/submissions',
        summary: '分页查询本人投稿作品',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
    )
    .input(z.object({ query: readerQuery }))
    .output(DashboardSchema),
  create: userBase
    .errors({ WORK_TITLE_CONFLICT: DOMAIN_ERRORS.WORK_TITLE_CONFLICT })
    .meta(
      openapi({
        method: 'POST',
        path: '/user/submissions/works',
        summary: '创建待审作品',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
      bodyLimit({ maxBytes: 16 * 1024 }),
    )
    .input(z.object({ body: SubmissionCreateBodySchema }))
    .output(workResult),
  edit: userBase
    .errors({ WORK_TITLE_CONFLICT: DOMAIN_ERRORS.WORK_TITLE_CONFLICT })
    .meta(
      openapi({
        method: 'PATCH',
        path: '/user/submissions/works/{id}',
        summary: '保存投稿作品资料',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
      bodyLimit({ maxBytes: 16 * 1024 }),
    )
    .input(z.object({ params: SubmissionIdParamsSchema, body: SubmissionEditBodySchema }))
    .output(workResult),
  takeDownWork: userBase
    .meta(
      openapi({
        method: 'POST',
        path: '/user/submissions/works/{id}/take-down',
        successStatus: 204,
        summary: '下架本人已发布投稿作品',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
    )
    .input(z.object({ params: SubmissionIdParamsSchema }))
    .output(z.void()),
  submit: userBase
    .meta(
      openapi({
        method: 'POST',
        path: '/user/submissions/works/{id}/submit',
        summary: '提交作品审核',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
    )
    .input(z.object({ params: SubmissionIdParamsSchema }))
    .output(workResult),
  withdraw: userBase
    .meta(
      openapi({
        method: 'POST',
        path: '/user/submissions/works/{id}/withdraw',
        summary: '撤回待审核作品',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
    )
    .input(z.object({ params: SubmissionIdParamsSchema }))
    .output(workResult),
  removeChapter: userBase
    .meta(
      openapi({
        method: 'DELETE',
        path: '/user/submissions/chapters/{id}',
        summary: '移除未发布章节或待审替换',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
    )
    .input(z.object({ params: SubmissionIdParamsSchema }))
    .output(workResult),
  createCoverUpload: userBase
    .meta(
      openapi({
        method: 'POST',
        path: '/user/submissions/works/{id}/cover/upload',
        summary: '签发投稿封面上传地址',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
      bodyLimit({ maxBytes: 1024 }),
    )
    .input(z.object({ params: SubmissionIdParamsSchema, body: SubmissionCoverUploadBodySchema }))
    .output(SubmissionCoverUploadOutputSchema),
  bindCover: userBase
    .errors({ RESOURCE_INVALID: DOMAIN_ERRORS.RESOURCE_INVALID })
    .meta(
      openapi({
        method: 'POST',
        path: '/user/submissions/works/{id}/cover',
        summary: '核验并绑定投稿封面',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
      bodyLimit({ maxBytes: 1024 }),
    )
    .input(
      z.object({
        params: SubmissionIdParamsSchema,
        body: z.object({ resourceId: PositiveIntIdSchema }),
      }),
    )
    .output(workResult),
  initUpload: userBase
    .errors({ CHAPTER_TITLE_CONFLICT: DOMAIN_ERRORS.CHAPTER_TITLE_CONFLICT })
    .meta(
      openapi({
        method: 'POST',
        path: '/user/submissions/works/{workId}/chapters/uploads',
        successStatus: 201,
        summary: '初始化投稿章节直传',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
      bodyLimit({ maxBytes: 512 * 1024 }),
    )
    .input(z.object({ params: workParams, body: SubmissionUploadInitBodySchema }))
    .output(
      z.object({
        resourceId: PositiveIntIdSchema,
        originalProductId: PositiveIntIdSchema.nullable(),
        files: z.array(ChapterUploadFileSchema.extend({ url: z.string().min(1) })),
      }),
    ),
  presignUpload: userBase
    .errors({ UPLOAD_STATE_CONFLICT: DOMAIN_ERRORS.UPLOAD_STATE_CONFLICT })
    .meta(
      openapi({
        method: 'POST',
        path: '/user/submissions/works/{workId}/chapters/uploads/{resourceId}/presign',
        summary: '续签投稿章节上传地址',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
      bodyLimit({ maxBytes: 256 * 1024 }),
    )
    .input(z.object({ params: uploadParams, body: SubmissionUploadPresignBodySchema }))
    .output(ChapterUploadReceiptSchema),
  commitUpload: userBase
    .errors({
      CHAPTER_TITLE_CONFLICT: DOMAIN_ERRORS.CHAPTER_TITLE_CONFLICT,
      UPLOAD_STATE_CONFLICT: DOMAIN_ERRORS.UPLOAD_STATE_CONFLICT,
      UPLOAD_PRODUCT_INVALID: DOMAIN_ERRORS.UPLOAD_PRODUCT_INVALID,
    })
    .meta(
      openapi({
        method: 'POST',
        path: '/user/submissions/works/{workId}/chapters/uploads/{resourceId}/commit',
        summary: '核验投稿章节并写入草稿',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
      bodyLimit({ maxBytes: 512 * 1024 }),
    )
    .input(z.object({ params: uploadParams, body: SubmissionUploadCommitBodySchema }))
    .output(
      z.object({
        chapterId: PositiveIntIdSchema,
        workId: PositiveIntIdSchema,
        title: z.string(),
        pageCount: z.number().int().nonnegative().nullable(),
        wordCount: z.number().int().nonnegative().nullable(),
        published: z.boolean(),
        workPublished: z.boolean(),
      }),
    ),
  preview: userBase
    .meta(
      openapi({
        method: 'POST',
        path: '/user/submissions/preview',
        summary: '只读预览',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
      bodyLimit({ maxBytes: 1024 }),
    )
    .input(z.object({ body: PreviewSchema }))
    .output(PreviewOutput),
};
