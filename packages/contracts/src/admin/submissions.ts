import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import { bodyLimit } from '../body-limit.ts';
import { DOMAIN_ERRORS } from '../errors.ts';
import {
  AdminSubmissionGrantBodySchema,
  AdminSubmissionListQuerySchema,
  AdminSubmissionLookupQuerySchema,
  AdminSubmissionReviewBodySchema,
  AdminSubmissionTakeDownBodySchema,
  DashboardSchema,
  PreviewOutput,
  PreviewSchema,
  SubmissionAccountSchema,
  SubmissionIdParamsSchema,
} from '../submissions.ts';

export type {
  AdminSubmissionGrantBody,
  AdminSubmissionListQuery,
  AdminSubmissionListTab,
  AdminSubmissionLookupQuery,
  AdminSubmissionReviewBody,
  AdminSubmissionTakeDownBody,
  Dashboard,
  Preview,
  PreviewBlocks,
} from '../submissions.ts';

export const adminSubmissionsContract = {
  list: adminBase
    .meta(
      openapi({
        method: 'GET',
        path: '/admin/submissions',
        summary: '分页查询投稿审核与白名单列表',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
    )
    .input(z.object({ query: AdminSubmissionListQuerySchema }))
    .output(DashboardSchema),
  lookupUser: adminBase
    .meta(
      openapi({
        method: 'GET',
        path: '/admin/submissions/users',
        summary: '按完整邮箱或 UID 精确查找用户',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
    )
    .input(z.object({ query: AdminSubmissionLookupQuerySchema }))
    .output(z.array(SubmissionAccountSchema)),
  grantAccess: adminBase
    .meta(
      openapi({
        method: 'POST',
        path: '/admin/submissions/users/{id}/access',
        successStatus: 204,
        summary: '开通或撤销读者投稿权限',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
      bodyLimit({ maxBytes: 1024 }),
    )
    .input(z.object({ params: SubmissionIdParamsSchema, body: AdminSubmissionGrantBodySchema }))
    .output(z.void()),
  review: adminBase
    .errors({
      WORK_TITLE_CONFLICT: DOMAIN_ERRORS.WORK_TITLE_CONFLICT,
      CHAPTER_TITLE_CONFLICT: DOMAIN_ERRORS.CHAPTER_TITLE_CONFLICT,
      UPLOAD_STATE_CONFLICT: DOMAIN_ERRORS.UPLOAD_STATE_CONFLICT,
    })
    .meta(
      openapi({
        method: 'POST',
        path: '/admin/submissions/works/{id}/review',
        successStatus: 204,
        summary: '审核通过或退回投稿作品',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
      bodyLimit({ maxBytes: 4096 }),
    )
    .input(z.object({ params: SubmissionIdParamsSchema, body: AdminSubmissionReviewBodySchema }))
    .output(z.void()),
  takeDownWork: adminBase
    .meta(
      openapi({
        method: 'POST',
        path: '/admin/submissions/works/{id}/take-down',
        successStatus: 204,
        summary: '强制下架或限制重新上架投稿作品',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
      bodyLimit({ maxBytes: 4096 }),
    )
    .input(z.object({ params: SubmissionIdParamsSchema, body: AdminSubmissionTakeDownBodySchema }))
    .output(z.void()),
  unlockWork: adminBase
    .meta(
      openapi({
        method: 'POST',
        path: '/admin/submissions/works/{id}/unlock',
        successStatus: 204,
        summary: '解除投稿作品上架限制',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
    )
    .input(z.object({ params: SubmissionIdParamsSchema }))
    .output(z.void()),
  preview: adminBase
    .meta(
      openapi({
        method: 'POST',
        path: '/admin/submissions/preview',
        summary: '只读预览',
        inputStructure: 'detailed',
        tags: ['Submissions'],
      }),
      bodyLimit({ maxBytes: 1024 }),
    )
    .input(z.object({ body: PreviewSchema }))
    .output(PreviewOutput),
};
