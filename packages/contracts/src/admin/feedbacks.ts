import { openapi } from '@orpc/openapi';
import { z } from 'zod';

import { adminBase } from '../base.ts';
import {
  createPaginatedSchema,
  createPaginationQuerySchema,
  IsoDateTimeSchema,
  PositiveIntIdSchema,
  QueryBooleanSchema,
} from '../common/index.ts';

export const AdminFeedbackListQuerySchema = createPaginationQuerySchema({
  defaultPage: 1,
  defaultLimit: 20,
  maxLimit: 100,
})
  .extend({
    q: z.string().trim().min(1).max(100).optional(),
    hasContact: QueryBooleanSchema.optional(),
  })
  .strict();
export type AdminFeedbackListQuery = z.infer<typeof AdminFeedbackListQuerySchema>;

export const AdminFeedbackListItemSchema = z.object({
  id: PositiveIntIdSchema,
  content: z.string(),
  contact: z.string().nullable(),
  createdAt: IsoDateTimeSchema,
});
export type AdminFeedbackListItem = z.infer<typeof AdminFeedbackListItemSchema>;

export const AdminFeedbackListOutputSchema = createPaginatedSchema(AdminFeedbackListItemSchema);
export type AdminFeedbackListOutput = z.infer<typeof AdminFeedbackListOutputSchema>;

const list = adminBase
  .meta(
    openapi({
      method: 'GET',
      path: '/admin/feedbacks',
      inputStructure: 'detailed',
      summary: '分页查询后台意见反馈列表',
      tags: ['Admin / Feedbacks'],
    }),
  )
  .input(
    z.object({
      query: AdminFeedbackListQuerySchema,
    }),
  )
  .output(AdminFeedbackListOutputSchema);

export const adminFeedbacksContract = {
  list,
};
