import { z } from 'zod';

import { orpc } from '@/lib/orpc/client';
import { AdminTagListQuerySchema } from '@moelian/contracts/admin';
import { TagKindSchema } from '@moelian/contracts/common';

export const TAGS_PAGE_SIZE = 20;
export const TAG_SEARCH_MAX_LENGTH = AdminTagListQuerySchema.shape.q.unwrap().maxLength ?? 64;

const TagKindFilterSchema = z.union([z.literal('all'), TagKindSchema]);
export type TagKindFilter = z.infer<typeof TagKindFilterSchema>;

export const isTagKindFilter = (value: unknown): value is TagKindFilter =>
  TagKindFilterSchema.safeParse(value).success;

const createTagsSearchSchema = () =>
  z.object({
    kind: TagKindFilterSchema.catch('all'),
    q: z
      .string()
      .trim()
      .optional()
      .transform((value) => (value !== undefined && value.length > 0 ? value : undefined))
      .pipe(AdminTagListQuerySchema.shape.q)
      .catch(undefined),
    page: z.coerce.number().int().min(1).catch(1),
  });

export const tagsSearchSchema = createTagsSearchSchema();

export type TagsSearch = z.infer<typeof tagsSearchSchema>;

export const DEFAULT_TAGS_SEARCH: TagsSearch = tagsSearchSchema.parse({});

export const buildTagsListQueryOptions = (search: TagsSearch) =>
  orpc.admin.tags.list.queryOptions({
    input: {
      query: {
        page: search.page,
        limit: TAGS_PAGE_SIZE,
        kind: search.kind === 'all' ? undefined : search.kind,
        q: search.q,
      },
    },
  });
