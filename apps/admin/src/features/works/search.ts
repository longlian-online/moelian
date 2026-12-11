import { z } from 'zod';

import {
  DEFAULT_ANALYTICS_PRESET,
  WorkAnalyticsSearchFields,
} from '@/features/analytics/date-range';
import { orpc } from '@/lib/orpc/client';
import { createOptionalQueryTextSchema, createPageSearchSchema } from '@/lib/search-params';
import { AdminChapterListQuerySchema, AdminWorkListQuerySchema } from '@moelian/contracts/admin';
import type { AdminWorkListQuery } from '@moelian/contracts/admin';
import {
  AdminWorkSortKey,
  ContentTypeSchema,
  LengthTypeSchema,
  PublishStatusSchema,
  QueryBooleanSchema,
  QueryPositiveIntArraySchema,
  SerialStatusSchema,
  SortOrder,
  SortOrderSchema,
} from '@moelian/contracts/common';

import { WorkLibrarySortKeySchema } from './work-display';
import type { WorkLibrarySortKey } from './work-display';

export const DEFAULT_WORKS_PAGE_SIZE = AdminWorkListQuerySchema.shape.limit.parse(undefined);
export const WORKS_PAGE_SIZE_OPTIONS = [
  DEFAULT_WORKS_PAGE_SIZE,
  DEFAULT_WORKS_PAGE_SIZE * 2,
  DEFAULT_WORKS_PAGE_SIZE * 4,
] as const;
export const DEFAULT_WORKS_SORT: WorkLibrarySortKey = AdminWorkSortKey.createdAt;
export const DEFAULT_WORKS_ORDER: SortOrder = SortOrder.desc;

export const WORK_SEARCH_MAX_LENGTH = AdminWorkListQuerySchema.shape.q.unwrap().maxLength ?? 100;

export const WORKS_LIST_SEARCH_DEFAULTS = {
  sort: DEFAULT_WORKS_SORT,
  order: DEFAULT_WORKS_ORDER,
  page: 1,
  pageSize: DEFAULT_WORKS_PAGE_SIZE,
} as const;

const normalizeTagIds = (ids: Array<number> | undefined): Array<number> | undefined => {
  if (ids === undefined || ids.length === 0) {
    return undefined;
  }
  return [...new Set(ids)];
};

const createWorksListSearchSchema = () =>
  z.object({
    q: createOptionalQueryTextSchema(AdminWorkListQuerySchema.shape.q),
    status: PublishStatusSchema.optional().catch(undefined),
    contentType: ContentTypeSchema.optional().catch(undefined),
    lengthType: LengthTypeSchema.optional().catch(undefined),
    serialStatus: SerialStatusSchema.optional().catch(undefined),
    tagIds: QueryPositiveIntArraySchema.optional().transform(normalizeTagIds).catch(undefined),
    hasReadyDraft: QueryBooleanSchema.optional().catch(undefined),
    hasClassification: QueryBooleanSchema.optional().catch(undefined),
    sort: WorkLibrarySortKeySchema.default(DEFAULT_WORKS_SORT).catch(DEFAULT_WORKS_SORT),
    order: SortOrderSchema.default(DEFAULT_WORKS_ORDER).catch(DEFAULT_WORKS_ORDER),
    page: createPageSearchSchema(),
    pageSize: AdminWorkListQuerySchema.shape.limit
      .unwrap()
      .default(DEFAULT_WORKS_PAGE_SIZE)
      .catch(DEFAULT_WORKS_PAGE_SIZE),
  });

export const WorksListSearchSchema = createWorksListSearchSchema();
export type WorksListSearch = z.infer<typeof WorksListSearchSchema>;
export type WorksListSearchInput = z.input<typeof WorksListSearchSchema>;

export const toAdminWorkListQuery = (search: WorksListSearch): AdminWorkListQuery => {
  const normalizedQ = search.q?.trim();
  const normalizedTagIds = normalizeTagIds(search.tagIds);

  return {
    page: search.page,
    limit: search.pageSize,
    q: normalizedQ !== undefined && normalizedQ.length > 0 ? normalizedQ : undefined,
    status: search.status,
    contentType: search.contentType,
    lengthType: search.lengthType,
    serialStatus: search.serialStatus,
    tagIds: normalizedTagIds,
    hasReadyDraft: search.hasReadyDraft,
    hasClassification: search.hasClassification,
    sort: search.sort,
    order: search.order,
  };
};

export const countActiveWorkFilters = (search: WorksListSearch): number => {
  let count = 0;
  if (search.q !== undefined && search.q.trim().length > 0) {
    count += 1;
  }
  if (search.status !== undefined) {
    count += 1;
  }
  if (search.contentType !== undefined) {
    count += 1;
  }
  if (search.lengthType !== undefined) {
    count += 1;
  }
  if (search.serialStatus !== undefined) {
    count += 1;
  }
  if (search.tagIds !== undefined && search.tagIds.length > 0) {
    count += 1;
  }
  if (search.hasReadyDraft !== undefined) {
    count += 1;
  }
  if (search.hasClassification !== undefined) {
    count += 1;
  }
  return count;
};

export const WorkStudioTabSchema = z.enum(['chapters', 'info', 'classification', 'analytics']);
export type WorkStudioTab = z.infer<typeof WorkStudioTabSchema>;

export const WORK_STUDIO_SEARCH_DEFAULTS = {
  tab: 'chapters',
  preset: DEFAULT_ANALYTICS_PRESET,
} as const;

const createWorkStudioSearchSchema = () =>
  z.object({
    tab: WorkStudioTabSchema.default(WORK_STUDIO_SEARCH_DEFAULTS.tab).catch(
      WORK_STUDIO_SEARCH_DEFAULTS.tab,
    ),
    q: createOptionalQueryTextSchema(AdminChapterListQuerySchema.shape.q),
    status: PublishStatusSchema.optional().catch(undefined),
    order: SortOrderSchema.optional().catch(undefined),
    ...WorkAnalyticsSearchFields,
  });

export const WorkStudioSearchSchema = createWorkStudioSearchSchema();
export type WorkStudioSearch = z.infer<typeof WorkStudioSearchSchema>;
export type WorkStudioSearchInput = z.input<typeof WorkStudioSearchSchema>;

export const buildWorksListQueryOptions = (search: WorksListSearch) =>
  orpc.admin.works.list.queryOptions({
    input: { query: toAdminWorkListQuery(search) },
  });

export const buildWorkDetailQueryOptions = (workId: number) =>
  orpc.admin.works.get.queryOptions({
    input: { params: { id: workId } },
  });
