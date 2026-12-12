import { z } from 'zod';

import { orpc } from '@/lib/orpc/client';
import { createOptionalQueryTextSchema, createPageSearchSchema } from '@/lib/search-params';
import { AdminFeedbackListQuerySchema } from '@moelian/contracts/admin';
import { QueryBooleanSchema } from '@moelian/contracts/common';

export const FEEDBACK_PAGE_SIZE = 20;
export const FEEDBACK_SEARCH_MAX_LENGTH =
  AdminFeedbackListQuerySchema.shape.q.unwrap().maxLength ?? 100;

export const FEEDBACK_SEARCH_DEFAULTS = {
  page: 1,
} as const;

const createFeedbackSearchSchema = () =>
  z.object({
    q: createOptionalQueryTextSchema(AdminFeedbackListQuerySchema.shape.q),
    hasContact: QueryBooleanSchema.optional().catch(undefined),
    page: createPageSearchSchema(),
  });

export const FeedbackSearchSchema = createFeedbackSearchSchema();

export type FeedbackSearch = z.infer<typeof FeedbackSearchSchema>;
export type FeedbackSearchInput = z.input<typeof FeedbackSearchSchema>;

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
