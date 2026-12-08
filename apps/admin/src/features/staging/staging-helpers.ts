import { safe } from '@orpc/client';
import type { QueryClient } from '@tanstack/react-query';
import type { RefObject } from 'react';

import type { StatusBadgeTone } from '@/components/StatusBadge';
import { formatAdminUploadError } from '@/features/upload/engine';
import { invalidateWorkChapterCaches } from '@/features/works/work-cache';
import type { EnumOption } from '@/features/works/work-display';
import {
  DEFAULT_CREATE_WORK_VALUES,
  WORK_AUTHOR_MAX_LENGTH,
  WORK_GROUP_MAX_LENGTH,
  WORK_TITLE_MAX_LENGTH,
} from '@/features/works/work-form.schema';
import type { WorkFormValues } from '@/features/works/work-form.schema';
import { extractOrpcErrorCode, isSessionInvalidatedError, orpc, orpcClient } from '@/lib/orpc';
import type { AdminStagingUnitDetail, AdminStagingUnitListItem } from '@moelian/contracts/admin';
import {
  ContentType,
  StagingUnitStatus,
  StagingUnitStatusSchema,
  UPLOAD_LIMITS,
} from '@moelian/contracts/common';
import type { SuggestedWorkMeta } from '@moelian/contracts/common';
import type { AppErrorCode } from '@moelian/contracts/errors';
import { compareChapterTitles, normalizeUnicodeName } from '@moelian/upload-engine/core';

const READY_STAGING_COUNT_STALE_TIME_MS = 30_000;
const HOUR_MS = 60 * 60 * 1000;
const HOURS_PER_DAY = 24;
const URGENT_EXPIRY_HOURS = 6;
export const WARNING_EXPIRY_HOURS = 48;
const WORK_STAGING_QUERY_LIMIT = UPLOAD_LIMITS.MAX_CHAPTERS_PER_IMPORT;

const CONFLICT_ERROR_CODE: AppErrorCode = 'UPLOAD_STATE_CONFLICT';
const EXPIRED_ERROR_CODE: AppErrorCode = 'STAGING_UNIT_EXPIRED';
const UNCLASSIFIED_WORK_LABEL = '未识别作品';

interface StagingStatusMeta {
  readonly label: string;
  readonly tone: StatusBadgeTone;
}

export const STAGING_STATUS_META: Readonly<Record<StagingUnitStatus, StagingStatusMeta>> = {
  [StagingUnitStatus.Uploading]: { label: '上传中', tone: 'accent' },
  [StagingUnitStatus.Ready]: { label: '待整理', tone: 'warning' },
  [StagingUnitStatus.Promoted]: { label: '已转正', tone: 'success' },
  [StagingUnitStatus.Discarded]: { label: '已放弃', tone: 'neutral' },
  [StagingUnitStatus.Expired]: { label: '已过期', tone: 'danger' },
};

export const STAGING_STATUS_OPTIONS: ReadonlyArray<EnumOption<StagingUnitStatus>> =
  StagingUnitStatusSchema.options.map((value) => ({
    value,
    label: STAGING_STATUS_META[value].label,
  }));

export const createReadyStagingCountQueryOptions = () => ({
  ...orpc.admin.stagingUnits.list.queryOptions({
    input: {
      query: {
        status: StagingUnitStatus.Ready,
        page: 1,
        limit: 1,
      },
    },
  }),
  staleTime: READY_STAGING_COUNT_STALE_TIME_MS,
  retry: false as const,
});

export const createWorkReadyStagingQueryOptions = (workId: number) => ({
  ...orpc.admin.stagingUnits.list.queryOptions({
    input: {
      query: {
        workId,
        status: StagingUnitStatus.Ready,
        page: 1,
        limit: WORK_STAGING_QUERY_LIMIT,
      },
    },
  }),
  retry: false as const,
});

export const createStagingUnitDetailQueryOptions = (unitId: string) => ({
  ...orpc.admin.stagingUnits.get.queryOptions({
    input: { params: { id: unitId } },
  }),
  retry: false as const,
});

export const prefetchStagingUnitDetail = (client: QueryClient, unitId: string): void => {
  void client.query(createStagingUnitDetailQueryOptions(unitId)).catch(() => undefined);
};

interface StagingWorkClusterBase {
  readonly key: string;
  readonly displayTitle: string;
  readonly contentType: ContentType;
  readonly suggestedMeta: SuggestedWorkMeta | null;
  readonly units: ReadonlyArray<AdminStagingUnitListItem>;
  readonly totalFlaggedCount: number;
  readonly totalSize: number;
  readonly earliestExpiresAt: string;
  readonly latestCreatedAt: string;
}

export type StagingWorkCluster =
  | (StagingWorkClusterBase & {
      readonly bound: true;
      readonly workId: number;
      readonly isUnclassified: false;
    })
  | (StagingWorkClusterBase & {
      readonly bound: false;
      readonly workId: null;
      readonly isUnclassified: boolean;
    });

export const compareStagingUnits = (
  left: AdminStagingUnitListItem,
  right: AdminStagingUnitListItem,
): number => {
  if (left.sortHint !== right.sortHint) {
    return left.sortHint - right.sortHint;
  }
  const titleOrder = compareChapterTitles(left.title, right.title);
  if (titleOrder !== 0) {
    return titleOrder;
  }
  const createdOrder = left.createdAt.localeCompare(right.createdAt);
  if (createdOrder !== 0) {
    return createdOrder;
  }
  return left.id.localeCompare(right.id);
};

export const formatStagingUnitSize = (
  unit: Pick<AdminStagingUnitListItem, 'contentType' | 'keptCount' | 'wordCount'>,
): string =>
  unit.contentType === ContentType.Manga
    ? `${unit.keptCount} 页`
    : `${(unit.wordCount ?? 0).toLocaleString('zh-CN')} 字`;

const mergeSuggestedMeta = (
  current: SuggestedWorkMeta | null,
  incoming: SuggestedWorkMeta | null,
): SuggestedWorkMeta | null => {
  if (incoming === null) {
    return current;
  }
  if (current === null) {
    return incoming;
  }
  return {
    workTitle: current.workTitle ?? incoming.workTitle,
    author: current.author ?? incoming.author,
    group: current.group ?? incoming.group,
    rawSourceName: current.rawSourceName ?? incoming.rawSourceName,
  };
};

interface MutableClusterBucketBase {
  readonly key: string;
  readonly displayTitle: string;
  readonly contentType: ContentType;
  suggestedMeta: SuggestedWorkMeta | null;
  readonly units: Array<AdminStagingUnitListItem>;
  totalFlaggedCount: number;
  totalSize: number;
  earliestExpiresAt: string;
  latestCreatedAt: string;
}

type MutableClusterBucket =
  | (MutableClusterBucketBase & {
      readonly bound: true;
      readonly workId: number;
      readonly isUnclassified: false;
    })
  | (MutableClusterBucketBase & {
      readonly bound: false;
      readonly workId: null;
      readonly isUnclassified: boolean;
    });

export const groupStagingUnitsIntoClusters = (
  items: ReadonlyArray<AdminStagingUnitListItem>,
): ReadonlyArray<StagingWorkCluster> => {
  const buckets = new Map<string, MutableClusterBucket>();

  for (const item of items) {
    const rawSuggestedTitle = item.suggestedMeta?.workTitle?.trim() ?? '';
    const normalizedSuggestedTitle =
      rawSuggestedTitle.length > 0 ? normalizeUnicodeName(rawSuggestedTitle) : '';
    const isUnclassified = item.workId === null && normalizedSuggestedTitle.length === 0;
    const key =
      item.workId !== null
        ? `work:${item.workId}`
        : normalizedSuggestedTitle.length > 0
          ? `unbound:${item.contentType}:${normalizedSuggestedTitle.toLowerCase()}`
          : `unbound:${item.contentType}:__unclassified__`;
    const displayTitle =
      item.workId !== null
        ? (item.workTitle?.trim() ?? '') || `作品 #${item.workId}`
        : normalizedSuggestedTitle || UNCLASSIFIED_WORK_LABEL;

    const existing = buckets.get(key);
    if (existing === undefined) {
      const base: MutableClusterBucketBase = {
        key,
        displayTitle,
        contentType: item.contentType,
        suggestedMeta: item.suggestedMeta,
        units: [item],
        totalFlaggedCount: item.flaggedCount,
        totalSize: item.totalSize,
        earliestExpiresAt: item.expiresAt,
        latestCreatedAt: item.createdAt,
      };
      buckets.set(
        key,
        item.workId !== null
          ? { ...base, bound: true, workId: item.workId, isUnclassified: false }
          : { ...base, bound: false, workId: null, isUnclassified },
      );
      continue;
    }

    existing.units.push(item);
    existing.totalFlaggedCount += item.flaggedCount;
    existing.totalSize += item.totalSize;
    existing.suggestedMeta = mergeSuggestedMeta(existing.suggestedMeta, item.suggestedMeta);
    if (Date.parse(item.expiresAt) < Date.parse(existing.earliestExpiresAt)) {
      existing.earliestExpiresAt = item.expiresAt;
    }
    if (Date.parse(item.createdAt) > Date.parse(existing.latestCreatedAt)) {
      existing.latestCreatedAt = item.createdAt;
    }
  }

  return Array.from(buckets.values(), (bucket): StagingWorkCluster => {
    bucket.units.sort(compareStagingUnits);
    return bucket;
  }).toSorted((left, right) => {
    const timeDiff = Date.parse(right.latestCreatedAt) - Date.parse(left.latestCreatedAt);
    if (Number.isFinite(timeDiff) && timeDiff !== 0) {
      return timeDiff;
    }
    return left.key.localeCompare(right.key);
  });
};

export const flattenClusterUnitIds = (
  clusters: ReadonlyArray<StagingWorkCluster>,
): ReadonlyArray<string> => clusters.flatMap((cluster) => cluster.units.map((unit) => unit.id));

export const resolveAdjacentUnitId = (
  orderedIds: ReadonlyArray<string>,
  currentId: string | null,
  direction: 'prev' | 'next',
): string | null => {
  if (orderedIds.length === 0) {
    return null;
  }
  if (currentId === null) {
    return orderedIds[0] ?? null;
  }
  const index = orderedIds.indexOf(currentId);
  if (index === -1) {
    return orderedIds[0] ?? null;
  }
  const targetIndex = direction === 'next' ? index + 1 : index - 1;
  return orderedIds[targetIndex] ?? null;
};

export interface StagingExpiryDescriptor {
  readonly expired: boolean;
  readonly urgent: boolean;
  readonly tone: Extract<StatusBadgeTone, 'danger' | 'warning' | 'neutral'>;
  readonly label: string;
}

export const describeStagingExpiry = (
  expiresAtIso: string,
  nowMs: number = Date.now(),
): StagingExpiryDescriptor => {
  const expiresAtMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expiresAtMs)) {
    return {
      expired: false,
      urgent: false,
      tone: 'neutral',
      label: '有效期未知',
    };
  }
  const remainingMs = expiresAtMs - nowMs;
  if (remainingMs <= 0) {
    return {
      expired: true,
      urgent: true,
      tone: 'danger',
      label: '已过期',
    };
  }
  if (remainingMs <= URGENT_EXPIRY_HOURS * HOUR_MS) {
    const hours = Math.ceil(remainingMs / HOUR_MS);
    return {
      expired: false,
      urgent: true,
      tone: 'danger',
      label: remainingMs < HOUR_MS ? '剩余不足 1 小时' : `剩余 ${hours} 小时`,
    };
  }
  if (remainingMs <= WARNING_EXPIRY_HOURS * HOUR_MS) {
    const hours = Math.ceil(remainingMs / HOUR_MS);
    return {
      expired: false,
      urgent: true,
      tone: 'warning',
      label: `剩余 ${hours} 小时`,
    };
  }
  const days = Math.ceil(remainingMs / (HOURS_PER_DAY * HOUR_MS));
  return {
    expired: false,
    urgent: false,
    tone: 'neutral',
    label: `剩余 ${days} 天`,
  };
};

export const isStagingConflictError = (error: unknown): boolean =>
  extractOrpcErrorCode(error) === CONFLICT_ERROR_CODE;

export const isStagingExpiredError = (error: unknown): boolean =>
  extractOrpcErrorCode(error) === EXPIRED_ERROR_CODE;

export interface StagingWorkbenchError {
  readonly kind: 'conflict' | 'expired' | 'error';
  readonly message: string;
  readonly isSessionInvalidated: boolean;
}

export const classifyStagingSaveError = (
  error: unknown,
  fallback: string,
): StagingWorkbenchError => {
  if (isSessionInvalidatedError(error)) {
    return {
      kind: 'error',
      message: '',
      isSessionInvalidated: true,
    };
  }
  if (isStagingConflictError(error)) {
    return {
      kind: 'conflict',
      message: '其他管理员已更新本话暂存内容，请刷新最新版本后重新确认修改。',
      isSessionInvalidated: false,
    };
  }
  if (isStagingExpiredError(error)) {
    return {
      kind: 'expired',
      message: '该暂存话已过期并被系统回收，请返回队列刷新最新列表。',
      isSessionInvalidated: false,
    };
  }
  return {
    kind: 'error',
    message: formatAdminUploadError(error, fallback),
    isSessionInvalidated: false,
  };
};

export const invalidateStagingCaches = (client: QueryClient, workId?: number | null): void => {
  void client.invalidateQueries({ queryKey: orpc.admin.stagingUnits.key() });
  if (workId !== undefined && workId !== null) {
    invalidateWorkChapterCaches(client, workId);
  }
};

const clipNormalizedText = (value: string | undefined, maxLength: number): string => {
  if (value === undefined) {
    return '';
  }
  return normalizeUnicodeName(value).trim().slice(0, maxLength);
};

export type StagingBindTarget = Pick<AdminStagingUnitListItem, 'id' | 'version'>;

export interface BatchStagingActionSummary {
  readonly successCount: number;
  readonly failedCount: number;
  readonly firstError: string | null;
  readonly sessionInvalidated: boolean;
}

export const summarizeBatchStagingResults = (
  results: ReadonlyArray<{ readonly error: unknown }>,
  fallbackError: string,
): BatchStagingActionSummary => {
  let successCount = 0;
  let failedCount = 0;
  let firstError: string | null = null;
  let sessionInvalidated = false;

  for (const { error } of results) {
    if (error === null) {
      successCount += 1;
      continue;
    }
    if (isSessionInvalidatedError(error)) {
      sessionInvalidated = true;
      continue;
    }
    failedCount += 1;
    firstError ??= formatAdminUploadError(error, fallbackError);
  }

  return { successCount, failedCount, firstError, sessionInvalidated };
};

export const bindStagingUnitsToWork = async (
  targetUnits: ReadonlyArray<StagingBindTarget>,
  workId: number,
): Promise<BatchStagingActionSummary> => {
  const results = await Promise.all(
    targetUnits.map((unit) =>
      safe(
        orpcClient.admin.stagingUnits.update({
          params: { id: unit.id },
          body: {
            version: unit.version,
            workId,
          },
        }),
      ),
    ),
  );

  return summarizeBatchStagingResults(results, '绑定归属作品失败');
};

export interface WorkbenchSaveOptions {
  readonly silentToast?: boolean;
  readonly deferInvalidate?: boolean;
}

export interface ScopedWorkbenchError {
  readonly unitId: string;
  readonly baseVersion: number;
  readonly error: StagingWorkbenchError;
}

export const resolveActiveWorkbenchError = (
  scoped: ScopedWorkbenchError | null,
  unitId: string,
  unitVersion: number,
): StagingWorkbenchError | null =>
  scoped?.unitId === unitId && scoped.baseVersion >= unitVersion ? scoped.error : null;

export interface WorkbenchSaveHandle {
  readonly save: (options?: WorkbenchSaveOptions) => Promise<number | null>;
}

export interface StagingWorkbenchDirtyEvent {
  readonly unitId: string;
  readonly version: number;
  readonly dirty: boolean;
}

export interface StagingWorkbenchProps {
  readonly unit: AdminStagingUnitDetail;
  readonly columns?: number;
  readonly onRequestRefresh: () => Promise<void>;
  readonly onDirtyChange?: (event: StagingWorkbenchDirtyEvent) => void;
  readonly saveHandleRef?: RefObject<WorkbenchSaveHandle | null>;
}

export const buildPrefilledWorkFormValues = (
  contentType: ContentType,
  suggestedMeta: SuggestedWorkMeta | null | undefined,
): WorkFormValues => ({
  ...DEFAULT_CREATE_WORK_VALUES,
  contentType,
  title: clipNormalizedText(suggestedMeta?.workTitle, WORK_TITLE_MAX_LENGTH),
  author: clipNormalizedText(suggestedMeta?.author, WORK_AUTHOR_MAX_LENGTH),
  group: clipNormalizedText(suggestedMeta?.group, WORK_GROUP_MAX_LENGTH),
});
