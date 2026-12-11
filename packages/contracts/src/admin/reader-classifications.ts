import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import {
  PositiveIntIdParamSchema,
  PositiveIntIdSchema,
  SerialStatusSchema,
  WorkTagBadgeSchema,
} from '../common/index.ts';

export const AdminWorkReaderClassificationParamsSchema = z.object({
  id: PositiveIntIdParamSchema,
});
export type AdminWorkReaderClassificationParams = z.infer<
  typeof AdminWorkReaderClassificationParamsSchema
>;

export const AdminWorkClassificationEndingItemSchema = z.object({
  tagId: PositiveIntIdSchema,
  name: z.string(),
  deleted: z.boolean(),
  count: z.number().int().nonnegative(),
  adopted: z.boolean(),
});
export type AdminWorkClassificationEndingItem = z.infer<
  typeof AdminWorkClassificationEndingItemSchema
>;

export const AdminWorkClassificationGenreItemSchema = z.object({
  tagId: PositiveIntIdSchema,
  name: z.string(),
  deleted: z.boolean(),
  total: z.number().int().nonnegative(),
  firstChapter: z.number().int().nonnegative(),
  serialLatestChapter: z.number().int().nonnegative(),
  completedLastChapter: z.number().int().nonnegative(),
  adopted: z.boolean(),
});
export type AdminWorkClassificationGenreItem = z.infer<
  typeof AdminWorkClassificationGenreItemSchema
>;

export const AdminWorkReaderClassificationSummaryOutputSchema = z.object({
  workId: PositiveIntIdSchema,
  title: z.string(),
  serialStatus: SerialStatusSchema,
  officialTags: z.array(WorkTagBadgeSchema),
  totals: z.object({
    all: z.number().int().nonnegative(),
    firstChapter: z.number().int().nonnegative(),
    serialLatestChapter: z.number().int().nonnegative(),
    completedLastChapter: z.number().int().nonnegative(),
  }),
  endings: z.array(AdminWorkClassificationEndingItemSchema),
  genres: z.array(AdminWorkClassificationGenreItemSchema),
});
export type AdminWorkReaderClassificationSummaryOutput = z.infer<
  typeof AdminWorkReaderClassificationSummaryOutputSchema
>;

const summary = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/works/{id}/reader-classifications',
      inputStructure: 'detailed',
      summary: '查询后台单作品读者分类统计汇总',
      tags: ['Admin / ReaderClassifications'],
    }),
  )
  .input(
    z.object({
      params: AdminWorkReaderClassificationParamsSchema,
    }),
  )
  .output(AdminWorkReaderClassificationSummaryOutputSchema);

export const adminReaderClassificationsContract = {
  summary,
};
