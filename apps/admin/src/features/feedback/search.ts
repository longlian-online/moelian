import { z } from 'zod';

import { orpc } from '@/lib/orpc/client';
import { AdminFeedbackListQuerySchema } from '@moelian/contracts/admin';
import { QueryBooleanSchema } from '@moelian/contracts/common';

export const FEEDBACK_PAGE_SIZE = 20;
export const FEEDBACK_SEARCH_MAX_LENGTH =
  AdminFeedbackListQuerySchema.shape.q.unwrap().maxLength ?? 100;

const createFeedbackSearchSchema = () =>
  z.object({
    q: z
      .string()
      .trim()
      .optional()
      .transform((value) => (value !== undefined && value.length > 0 ? value : undefined))
      .pipe(AdminFeedbackListQuerySchema.shape.q)
      .catch(undefined),
    hasContact: QueryBooleanSchema.optional().catch(undefined),
    page: z.coerce.number().int().min(1).catch(1),
  });

export const feedbackSearchSchema = createFeedbackSearchSchema();

export type FeedbackSearch = z.infer<typeof feedbackSearchSchema>;

export const DEFAULT_FEEDBACK_SEARCH: FeedbackSearch = feedbackSearchSchema.parse({});

export const buildFeedbackListQueryOptions = (search: FeedbackSearch) =>
  orpc.admin.feedbacks.list.queryOptions({
    input: {
      query: {
        page: search.page,
        limit: FEEDBACK_PAGE_SIZE,
        q: search.q,
        hasContact: search.hasContact,
      },
    },
  });
