import { z } from 'zod';

import {
  ContentTypeSchema,
  createPaginatedSchema,
  createPaginationQuerySchema,
  IsoDateTimeSchema,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  SerialStatusSchema,
} from '../common/index.ts';

export const USER_SHELF_BATCH_MAX = 200;

export const UserWorkIdParamsSchema = z.object({
  workId: PositiveIntIdParamSchema,
});
export type UserWorkIdParams = z.infer<typeof UserWorkIdParamsSchema>;

export const UserShelfSortSchema = z.enum(['SAVED_AT', 'LAST_READ', 'UPDATED']);
export type UserShelfSort = z.infer<typeof UserShelfSortSchema>;

export const UserShelfReadStatusSchema = z.enum(['UNREAD', 'READING', 'UPDATED']);
export type UserShelfReadStatus = z.infer<typeof UserShelfReadStatusSchema>;

export const UserReadingPositionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('manga'),
    pageIndex: z.number().int().nonnegative(),
    totalPages: z.number().int().nonnegative(),
  }),
  z.object({
    kind: z.literal('novel'),
    percentage: z.number().min(0).max(1),
    anchorIndex: z.number().int().nonnegative(),
    offsetRatio: z.number().min(0).max(1),
  }),
]);
export type UserReadingPosition = z.infer<typeof UserReadingPositionSchema>;

export const UserShelfWorkSchema = z.object({
  id: PositiveIntIdSchema,
  title: z.string(),
  author: z.string(),
  contentType: ContentTypeSchema,
  serialStatus: SerialStatusSchema,
  coverUrl: z.string().nullable(),
  publishedChapterCount: z.number().int().nonnegative(),
  lastChapterPublishedAt: IsoDateTimeSchema.nullable(),
});
export type UserShelfWork = z.infer<typeof UserShelfWorkSchema>;

export const UserReadingProgressSummarySchema = z.object({
  chapterId: PositiveIntIdSchema.nullable(),
  chapterTitle: z.string().nullable(),
  chapterIndex: z.number().int().positive().nullable(),
  chapterAvailable: z.boolean(),
  position: UserReadingPositionSchema,
  lastReadAt: IsoDateTimeSchema,
});
export type UserReadingProgressSummary = z.infer<typeof UserReadingProgressSummarySchema>;

export const UserShelfListQuerySchema = createPaginationQuerySchema({
  defaultPage: 1,
  defaultLimit: 50,
  maxLimit: USER_SHELF_BATCH_MAX,
}).extend({
  contentType: ContentTypeSchema.optional(),
  serialStatus: SerialStatusSchema.optional(),
  readStatus: UserShelfReadStatusSchema.optional(),
  key: z.string().trim().max(100).optional(),
  sort: UserShelfSortSchema.default('SAVED_AT'),
});
export type UserShelfListQuery = z.infer<typeof UserShelfListQuerySchema>;

export const UserShelfItemSchema = z.object({
  work: UserShelfWorkSchema,
  savedAt: IsoDateTimeSchema,
  readingProgress: UserReadingProgressSummarySchema.nullable(),
  hasNewChapter: z.boolean(),
});
export type UserShelfItem = z.infer<typeof UserShelfItemSchema>;

export const UserShelfListOutputSchema = createPaginatedSchema(UserShelfItemSchema);
export type UserShelfListOutput = z.infer<typeof UserShelfListOutputSchema>;

export const UserShelfAddOutputSchema = z.object({
  workId: PositiveIntIdSchema,
  savedAt: IsoDateTimeSchema,
});
export type UserShelfAddOutput = z.infer<typeof UserShelfAddOutputSchema>;

export const UserWorkShelfStateSchema = z.object({
  workId: PositiveIntIdSchema,
  inShelf: z.boolean(),
  savedAt: IsoDateTimeSchema.nullable(),
  readingProgress: UserReadingProgressSummarySchema.nullable(),
});
export type UserWorkShelfState = z.infer<typeof UserWorkShelfStateSchema>;

export const UserHistoryListQuerySchema = createPaginationQuerySchema({
  defaultPage: 1,
  defaultLimit: 50,
  maxLimit: USER_SHELF_BATCH_MAX,
}).extend({
  contentType: ContentTypeSchema.optional(),
  serialStatus: SerialStatusSchema.optional(),
  key: z.string().trim().max(100).optional(),
});
export type UserHistoryListQuery = z.infer<typeof UserHistoryListQuerySchema>;

export const UserHistoryItemSchema = z.object({
  work: UserShelfWorkSchema,
  inShelf: z.boolean(),
  readingProgress: UserReadingProgressSummarySchema,
});
export type UserHistoryItem = z.infer<typeof UserHistoryItemSchema>;

export const UserHistoryListOutputSchema = createPaginatedSchema(UserHistoryItemSchema);
export type UserHistoryListOutput = z.infer<typeof UserHistoryListOutputSchema>;

export const UserUpsertHistoryBodySchema = z.object({
  chapterId: PositiveIntIdSchema,
  position: UserReadingPositionSchema,
  clientUpdatedAt: IsoDateTimeSchema.optional(),
});
export type UserUpsertHistoryBody = z.infer<typeof UserUpsertHistoryBodySchema>;

export const UserBatchRemoveWorksBodySchema = z.object({
  workIds: z.array(PositiveIntIdSchema).min(1).max(USER_SHELF_BATCH_MAX),
});
export type UserBatchRemoveWorksBody = z.infer<typeof UserBatchRemoveWorksBodySchema>;

export const UserRemovedCountOutputSchema = z.object({
  removedCount: z.number().int().nonnegative(),
});
export type UserRemovedCountOutput = z.infer<typeof UserRemovedCountOutputSchema>;

const UserMergeLocalHistoryItemSchema = z.object({
  workId: PositiveIntIdSchema,
  chapterId: PositiveIntIdSchema,
  position: UserReadingPositionSchema,
  clientUpdatedAt: IsoDateTimeSchema,
});

export const UserMergeLocalShelfBodySchema = z.object({
  shelfWorkIds: z.array(PositiveIntIdSchema).max(USER_SHELF_BATCH_MAX).optional(),
  histories: z.array(UserMergeLocalHistoryItemSchema).max(USER_SHELF_BATCH_MAX).optional(),
});
export type UserMergeLocalShelfBody = z.infer<typeof UserMergeLocalShelfBodySchema>;

export const UserMergeLocalShelfOutputSchema = z.object({
  mergedShelfCount: z.number().int().nonnegative(),
  mergedHistoryCount: z.number().int().nonnegative(),
  skippedCount: z.number().int().nonnegative(),
});
export type UserMergeLocalShelfOutput = z.infer<typeof UserMergeLocalShelfOutputSchema>;
