import { z } from 'zod';

import {
  ContentTypeSchema,
  createPaginatedSchema,
  createPaginationQuerySchema,
  IsoDateTimeSchema,
  MAX_INT32,
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  SerialStatusSchema,
} from '../common/index.ts';

export const USER_SHELF_PAGE_LIMIT = 20;
const USER_SHELF_PAGE_MAX_LIMIT = 200;
export const USER_SHELF_BATCH_MAX = 200;

export const UserWorkIdParamsSchema = z.object({
  workId: PositiveIntIdParamSchema,
});
export type UserWorkIdParams = z.infer<typeof UserWorkIdParamsSchema>;

export const UserShelfSort = {
  SAVED_AT: 'SAVED_AT',
  LAST_READ: 'LAST_READ',
  UPDATED: 'UPDATED',
} as const;
export type UserShelfSort = (typeof UserShelfSort)[keyof typeof UserShelfSort];
export const UserShelfSortSchema = z.enum(UserShelfSort);

export const UserReadingPositionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('manga'),
    pageIndex: z.number().int().nonnegative().max(MAX_INT32),
    totalPages: z.number().int().nonnegative().max(MAX_INT32),
  }),
  z.object({
    kind: z.literal('novel'),
    percentage: z.number().min(0).max(1),
    anchorIndex: z.number().int().nonnegative().max(MAX_INT32),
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

export const computeHasNewChapter = (
  lastChapterPublishedAt: string | Date | null,
  lastReadAt: string | Date | null,
): boolean => {
  if (lastChapterPublishedAt === null || lastReadAt === null) return false;
  const publishedMs =
    lastChapterPublishedAt instanceof Date
      ? lastChapterPublishedAt.getTime()
      : Date.parse(lastChapterPublishedAt);
  const readMs = lastReadAt instanceof Date ? lastReadAt.getTime() : Date.parse(lastReadAt);
  return Number.isFinite(publishedMs) && Number.isFinite(readMs) && publishedMs > readMs;
};

export const UserShelfListQuerySchema = createPaginationQuerySchema({
  defaultPage: 1,
  defaultLimit: USER_SHELF_PAGE_LIMIT,
  maxLimit: USER_SHELF_PAGE_MAX_LIMIT,
}).extend({
  contentType: ContentTypeSchema.optional(),
  sort: UserShelfSortSchema.default(UserShelfSort.SAVED_AT),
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
  defaultLimit: USER_SHELF_PAGE_LIMIT,
  maxLimit: USER_SHELF_PAGE_MAX_LIMIT,
}).extend({
  contentType: ContentTypeSchema.optional(),
});
export type UserHistoryListQuery = z.infer<typeof UserHistoryListQuerySchema>;

export const UserHistoryItemSchema = z.object({
  work: UserShelfWorkSchema,
  readingProgress: UserReadingProgressSummarySchema,
});
export type UserHistoryItem = z.infer<typeof UserHistoryItemSchema>;

export const UserHistoryListOutputSchema = createPaginatedSchema(UserHistoryItemSchema);
export type UserHistoryListOutput = z.infer<typeof UserHistoryListOutputSchema>;

export const UserUpsertHistoryBodySchema = z.object({
  chapterId: PositiveIntIdSchema,
  position: UserReadingPositionSchema,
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
