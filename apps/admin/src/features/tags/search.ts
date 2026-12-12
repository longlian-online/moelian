import { z } from 'zod';

import { orpc } from '@/lib/orpc/client';
import { createOptionalQueryTextSchema, createPageSearchSchema } from '@/lib/search-params';
import { AdminTagListQuerySchema } from '@moelian/contracts/admin';
import { TagKindSchema } from '@moelian/contracts/common';

export const TAGS_PAGE_SIZE = 20;
export const TAG_SEARCH_MAX_LENGTH = AdminTagListQuerySchema.shape.q.unwrap().maxLength ?? 64;

const TagKindFilterSchema = z.union([z.literal('all'), TagKindSchema]);
export type TagKindFilter = z.infer<typeof TagKindFilterSchema>;

export const isTagKindFilter = (value: unknown): value is TagKindFilter =>
  TagKindFilterSchema.safeParse(value).success;

export const TAGS_SEARCH_DEFAULTS = {
  kind: 'all',
  page: 1,
} as const;

const createTagsSearchSchema = () =>
  z.object({
    kind: TagKindFilterSchema.default(TAGS_SEARCH_DEFAULTS.kind).catch(TAGS_SEARCH_DEFAULTS.kind),
    q: createOptionalQueryTextSchema(AdminTagListQuerySchema.shape.q),
    page: createPageSearchSchema(),
  });

export const TagsSearchSchema = createTagsSearchSchema();

export type TagsSearch = z.infer<typeof TagsSearchSchema>;
export type TagsSearchInput = z.input<typeof TagsSearchSchema>;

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
