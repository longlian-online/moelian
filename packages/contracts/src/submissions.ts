import { z } from 'zod';

import {
  ContentTypeSchema,
  createPositiveIntParamSchema,
  IsoDateTimeSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  PublishStatusSchema,
  ResolvedNovelBlockSchema,
  WorkEntrySchema,
  WorkTagBadgeSchema,
} from './common/index.ts';

export const SubmissionIdParamsSchema = z.object({
  id: PositiveIntIdParamSchema,
});

const WorkReviewStateSchema = z.enum(['Editing', 'Pending']);

const SubmissionReasonSchema = z.string().trim().min(1).max(500);

export const SubmissionAccountSchema = z.object({
  id: PositiveIntIdSchema,
  nickname: z.string(),
  email: z.string(),
  enabled: z.boolean(),
  active: z.boolean(),
});

const SubmissionChapterSchema = z.object({
  id: PositiveIntIdSchema,
  title: z.string(),
  status: PublishStatusSchema,
  wordCount: z.number().int().nonnegative().nullable(),
  pageCount: z.number().int().nonnegative().nullable(),
  pendingReplace: z.boolean(),
});

const SubmissionWorkSchema = z.object({
  id: PositiveIntIdSchema,
  contentType: ContentTypeSchema,
  title: z.string(),
  author: z.string(),
  description: z.string(),
  lengthType: WorkEntrySchema.shape.lengthType,
  serialStatus: WorkEntrySchema.shape.serialStatus,
  group: z.string().nullable(),
  tags: z.array(WorkTagBadgeSchema),
  coverUrl: z.string().nullable(),
  status: PublishStatusSchema,
  reviewState: WorkReviewStateSchema,
  reason: z.string().nullable(),
  blocked: z.boolean(),
  hasChanges: z.boolean(),
  submittedAt: IsoDateTimeSchema.nullable(),
  chapters: z.array(SubmissionChapterSchema),
});
export type SubmissionWork = z.infer<typeof SubmissionWorkSchema>;

export const SubmissionCreateBodySchema = WorkEntrySchema.strict();
export type SubmissionCreateBody = z.infer<typeof SubmissionCreateBodySchema>;

export const SubmissionEditBodySchema = WorkEntrySchema.strict();
export type SubmissionEditBody = z.infer<typeof SubmissionEditBodySchema>;

const AdminSubmissionListTabSchema = z.enum(['users', 'pending', 'works', 'history']);
export type AdminSubmissionListTab = z.infer<typeof AdminSubmissionListTabSchema>;

export const AdminSubmissionListQuerySchema = z.object({
  tab: AdminSubmissionListTabSchema,
  page: createPositiveIntParamSchema(100000),
});
export type AdminSubmissionListQuery = z.infer<typeof AdminSubmissionListQuerySchema>;

export const AdminSubmissionLookupQuerySchema = z.object({
  search: z.union([z.email(), z.string().regex(/^[1-9]\d{0,9}$/)]),
});
export type AdminSubmissionLookupQuery = z.infer<typeof AdminSubmissionLookupQuerySchema>;

export const AdminSubmissionGrantBodySchema = z.object({
  enabled: z.boolean(),
});
export type AdminSubmissionGrantBody = z.infer<typeof AdminSubmissionGrantBodySchema>;

export const AdminSubmissionReviewBodySchema = z
  .object({
    approve: z.boolean(),
    submittedAt: IsoDateTimeSchema,
    reason: SubmissionReasonSchema.optional(),
  })
  .refine((body) => body.approve || !!body.reason, '请输入退回原因');
export type AdminSubmissionReviewBody = z.infer<typeof AdminSubmissionReviewBodySchema>;

export const AdminSubmissionTakeDownBodySchema = z.object({
  reason: SubmissionReasonSchema,
});
export type AdminSubmissionTakeDownBody = z.infer<typeof AdminSubmissionTakeDownBodySchema>;

export const PreviewSchema = z.object({
  id: PositiveIntIdSchema,
  source: z.enum(['chapter', 'cover']),
});
export const PreviewOutput = z.array(ResolvedNovelBlockSchema);

export const DashboardSchema = z.object({
  accounts: z.array(SubmissionAccountSchema),
  works: z.array(SubmissionWorkSchema),
  more: z.boolean(),
});

export type Dashboard = z.infer<typeof DashboardSchema>;
export type Preview = z.infer<typeof PreviewSchema>;
export type PreviewBlocks = z.infer<typeof PreviewOutput>;
