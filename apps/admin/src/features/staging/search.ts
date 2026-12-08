import { z } from 'zod';

import { AdminStagingUnitListQuerySchema } from '@moelian/contracts/admin';
import type { AdminStagingUnitListQuery } from '@moelian/contracts/admin';
import {
  ContentTypeSchema,
  PositiveIntIdParamSchema,
  QueryBooleanSchema,
  StagingUnitStatus,
  StagingUnitStatusSchema,
  UPLOAD_LIMITS,
} from '@moelian/contracts/common';

export const STAGING_PAGE_LIMIT = AdminStagingUnitListQuerySchema.shape.limit.parse(undefined);
export const STAGING_SEARCH_MAX_LENGTH =
  AdminStagingUnitListQuerySchema.shape.q.unwrap().maxLength ??
  UPLOAD_LIMITS.MAX_CHAPTER_TITLE_LENGTH;
export const DEFAULT_STAGING_STATUS: StagingUnitStatus = StagingUnitStatus.Ready;

const normalizeQueryText = (value: string | number | undefined): string | undefined => {
  if (value === undefined) {
    return undefined;
  }
  const trimmed = String(value).trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const createStagingSearchSchema = () =>
  z.object({
    status: StagingUnitStatusSchema.optional().catch(undefined),
    contentType: ContentTypeSchema.optional().catch(undefined),
    unboundOnly: QueryBooleanSchema.optional().catch(undefined),
    mineOnly: QueryBooleanSchema.optional().catch(undefined),
    q: z
      .union([z.string(), z.number()])
      .optional()
      .transform(normalizeQueryText)
      .pipe(AdminStagingUnitListQuerySchema.shape.q)
      .catch(undefined),
    page: PositiveIntIdParamSchema.optional().catch(undefined),
    unitId: z.uuid().optional().catch(undefined),
  });

export const StagingSearchSchema = createStagingSearchSchema();
export type StagingSearch = z.infer<typeof StagingSearchSchema>;

export const DEFAULT_STAGING_SEARCH: StagingSearch = StagingSearchSchema.parse({});

export const normalizeStagingSearch = (search: StagingSearch): StagingSearch => {
  const normalizedQ = search.q?.trim();
  return {
    status:
      search.status !== undefined && search.status !== DEFAULT_STAGING_STATUS
        ? search.status
        : undefined,
    contentType: search.contentType,
    unboundOnly: search.unboundOnly === true ? true : undefined,
    mineOnly: search.mineOnly === true ? true : undefined,
    q: normalizedQ !== undefined && normalizedQ.length > 0 ? normalizedQ : undefined,
    page: search.page !== undefined && search.page > 1 ? search.page : undefined,
    unitId: search.unitId,
  };
};

export const toAdminStagingListQuery = (
  search: StagingSearch,
  currentAdminId?: number | null,
): AdminStagingUnitListQuery => {
  const normalizedQ = search.q?.trim();
  return {
    page: search.page ?? 1,
    limit: STAGING_PAGE_LIMIT,
    status: search.status ?? DEFAULT_STAGING_STATUS,
    contentType: search.contentType,
    unboundOnly: search.unboundOnly === true ? true : undefined,
    uploaderId:
      search.mineOnly === true && currentAdminId !== undefined && currentAdminId !== null
        ? currentAdminId
        : undefined,
    q: normalizedQ !== undefined && normalizedQ.length > 0 ? normalizedQ : undefined,
  };
};

export const countActiveStagingFilters = (search: StagingSearch): number => {
  let count = 0;
  if (search.q !== undefined && search.q.trim().length > 0) {
    count += 1;
  }
  if (search.status !== undefined && search.status !== DEFAULT_STAGING_STATUS) {
    count += 1;
  }
  if (search.contentType !== undefined) {
    count += 1;
  }
  if (search.unboundOnly === true) {
    count += 1;
  }
  if (search.mineOnly === true) {
    count += 1;
  }
  return count;
};
