import { z } from 'zod';

import {
  AdminChapterListQuerySchema,
  AdminWorkListQuerySchema,
  AnalyticsChapterSortKeySchema,
} from '@moelian/contracts/admin';
import type { AdminWorkListQuery } from '@moelian/contracts/admin';
import {
  AdminWorkSortKey,
  ContentTypeSchema,
  LengthTypeSchema,
  PositiveIntIdParamSchema,
  PublishStatusSchema,
  QueryBooleanSchema,
  QueryPositiveIntArraySchema,
  SerialStatusSchema,
  SiteDateSchema,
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

const normalizeQueryText = (value: string | number | undefined): string | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const createOptionalQueryTextSchema = (target: z.ZodOptional<z.ZodString>) =>
  z
    .union([z.string(), z.number()])
    .optional()
    .transform(normalizeQueryText)
    .pipe(target)
    .catch(undefined);

const normalizeTagIds = (ids: ReadonlyArray<number> | undefined): Array<number> | undefined => {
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
    sort: WorkLibrarySortKeySchema.optional().catch(undefined),
    order: SortOrderSchema.optional().catch(undefined),
    page: PositiveIntIdParamSchema.optional().catch(undefined),
    pageSize: AdminWorkListQuerySchema.shape.limit.unwrap().optional().catch(undefined),
  });

export const WorksListSearchSchema = createWorksListSearchSchema();
export type WorksListSearch = z.infer<typeof WorksListSearchSchema>;

export const DEFAULT_WORKS_SEARCH: WorksListSearch = WorksListSearchSchema.parse({});

export const toAdminWorkListQuery = (search: WorksListSearch): AdminWorkListQuery => {
  const normalizedQ = search.q?.trim();
  const normalizedTagIds = normalizeTagIds(search.tagIds);

  return {
    page: search.page ?? 1,
    limit: search.pageSize ?? DEFAULT_WORKS_PAGE_SIZE,
    q: normalizedQ !== undefined && normalizedQ.length > 0 ? normalizedQ : undefined,
    status: search.status,
    contentType: search.contentType,
    lengthType: search.lengthType,
    serialStatus: search.serialStatus,
    tagIds: normalizedTagIds,
    hasReadyDraft: search.hasReadyDraft,
    hasClassification: search.hasClassification,
    sort: search.sort ?? DEFAULT_WORKS_SORT,
    order: search.order ?? DEFAULT_WORKS_ORDER,
  };
};

export const normalizeWorksSearch = (search: WorksListSearch): WorksListSearch => {
  const q = search.q?.trim();
  const tagIds = normalizeTagIds(search.tagIds);
  const effectiveSort = search.sort ?? DEFAULT_WORKS_SORT;
  const effectiveOrder = search.order ?? DEFAULT_WORKS_ORDER;
  const isDefaultSortOrder =
    effectiveSort === DEFAULT_WORKS_SORT && effectiveOrder === DEFAULT_WORKS_ORDER;

  return {
    q: q !== undefined && q.length > 0 ? q : undefined,
    status: search.status,
    contentType: search.contentType,
    lengthType: search.lengthType,
    serialStatus: search.serialStatus,
    tagIds,
    hasReadyDraft: search.hasReadyDraft,
    hasClassification: search.hasClassification,
    sort: isDefaultSortOrder ? undefined : effectiveSort,
    order: isDefaultSortOrder ? undefined : effectiveOrder,
    page: search.page !== undefined && search.page > 1 ? search.page : undefined,
    pageSize:
      search.pageSize !== undefined && search.pageSize !== DEFAULT_WORKS_PAGE_SIZE
        ? search.pageSize
        : undefined,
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

const WorkAnalyticsPresetSchema = z.enum(['7d', '30d', 'custom']);

const createWorkStudioSearchSchema = () =>
  z.object({
    tab: WorkStudioTabSchema.catch('chapters'),
    q: createOptionalQueryTextSchema(AdminChapterListQuerySchema.shape.q),
    status: PublishStatusSchema.optional().catch(undefined),
    order: SortOrderSchema.optional().catch(undefined),
    preset: WorkAnalyticsPresetSchema.optional().catch(undefined),
    start: SiteDateSchema.optional().catch(undefined),
    end: SiteDateSchema.optional().catch(undefined),
    analyticsSort: AnalyticsChapterSortKeySchema.optional().catch(undefined),
    analyticsOrder: SortOrderSchema.optional().catch(undefined),
    analyticsPage: PositiveIntIdParamSchema.optional().catch(undefined),
  });

export const WorkStudioSearchSchema = createWorkStudioSearchSchema();
export type WorkStudioSearch = z.infer<typeof WorkStudioSearchSchema>;

export const DEFAULT_WORK_STUDIO_SEARCH: WorkStudioSearch = WorkStudioSearchSchema.parse({});
