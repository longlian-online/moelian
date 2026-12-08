import { createORPCErrorFromJson } from '@orpc/client';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';

import {
  countActiveStagingFilters,
  DEFAULT_STAGING_SEARCH,
  DEFAULT_STAGING_STATUS,
  normalizeStagingSearch,
  STAGING_PAGE_LIMIT,
  STAGING_SEARCH_MAX_LENGTH,
  StagingSearchSchema,
  toAdminStagingListQuery,
} from '@/features/staging/search';
import {
  buildPrefilledWorkFormValues,
  classifyStagingSaveError,
  compareStagingUnits,
  describeStagingExpiry,
  flattenClusterUnitIds,
  formatStagingUnitSize,
  groupStagingUnitsIntoClusters,
  invalidateStagingCaches,
  isStagingConflictError,
  isStagingExpiredError,
  resolveAdjacentUnitId,
  STAGING_STATUS_META,
  STAGING_STATUS_OPTIONS,
} from '@/features/staging/staging-helpers';
import {
  WORK_AUTHOR_MAX_LENGTH,
  WORK_GROUP_MAX_LENGTH,
  WORK_TITLE_MAX_LENGTH,
} from '@/features/works/work-form.schema';
import { orpc } from '@/lib/orpc';
import type { AdminStagingUnitListItem } from '@moelian/contracts/admin';
import { ContentType, StagingUnitStatus } from '@moelian/contracts/common';
import { APP_ERRORS } from '@moelian/contracts/errors';

const UNIT_UUID_1 = '0195f100-0000-7000-8000-000000000001';
const UNIT_UUID_2 = '0195f100-0000-7000-8000-000000000002';
const UNIT_UUID_3 = '0195f100-0000-7000-8000-000000000003';
const UNIT_UUID_4 = '0195f100-0000-7000-8000-000000000004';
const UNIT_UUID_5 = '0195f100-0000-7000-8000-000000000005';

const createUnitItem = (
  overrides: Partial<AdminStagingUnitListItem> & { readonly id: string; readonly title: string },
): AdminStagingUnitListItem => ({
  batchKey: null,
  sourceBundleName: 'bundle.zip',
  uploaderId: 1,
  uploaderName: '编辑小莲',
  contentType: ContentType.Manga,
  status: StagingUnitStatus.Ready,
  workId: null,
  workTitle: null,
  targetChapterId: null,
  promotedChapterId: null,
  sortHint: 0,
  suggestedMeta: null,
  fileCount: 10,
  keptCount: 10,
  flaggedCount: 0,
  totalSize: 1024 * 1024,
  pageCount: 10,
  wordCount: null,
  version: 1,
  expiresAt: '2026-12-20T00:00:00.000Z',
  createdAt: '2026-12-08T01:00:00.000Z',
  updatedAt: '2026-12-08T01:00:00.000Z',
  previewUrl: null,
  ...overrides,
});

describe('staging search params', () => {
  it('清洗脏参数并正确映射为 page + limit 后端查询', () => {
    const parsed = StagingSearchSchema.parse({
      status: 'InvalidStatus',
      contentType: ContentType.Manga,
      unboundOnly: 'true',
      mineOnly: 'true',
      q: '  拾荒少女  ',
      page: '2',
      unitId: 'not-a-uuid',
    });

    expect(parsed).toEqual({
      status: undefined,
      contentType: ContentType.Manga,
      unboundOnly: true,
      mineOnly: true,
      q: '拾荒少女',
      page: 2,
      unitId: undefined,
    });

    expect(toAdminStagingListQuery(parsed, 42)).toEqual({
      page: 2,
      limit: STAGING_PAGE_LIMIT,
      status: DEFAULT_STAGING_STATUS,
      contentType: ContentType.Manga,
      unboundOnly: true,
      uploaderId: 42,
      q: '拾荒少女',
    });

    expect(STAGING_SEARCH_MAX_LENGTH).toBe(128);
    expect(countActiveStagingFilters(parsed)).toBe(4);
    expect(countActiveStagingFilters(DEFAULT_STAGING_SEARCH)).toBe(0);
  });

  it('normalizeStagingSearch 剥离默认 Ready 状态与第 1 页并保留合法 unitId', () => {
    const normalized = normalizeStagingSearch({
      status: StagingUnitStatus.Ready,
      contentType: undefined,
      unboundOnly: false,
      mineOnly: false,
      q: '   ',
      page: 1,
      unitId: UNIT_UUID_1,
    });

    expect(normalized).toEqual({
      status: undefined,
      contentType: undefined,
      unboundOnly: undefined,
      mineOnly: undefined,
      q: undefined,
      page: undefined,
      unitId: UNIT_UUID_1,
    });
  });
});

describe('staging clustering and navigation', () => {
  it('按绑定作品与 NFD 归一化建议书名聚类并区分未识别作品桶，组内升序、组间降序', () => {
    const nfdTitle = 'くす\u3099しろ';
    const nfcTitle = 'くずしろ';
    const items: ReadonlyArray<AdminStagingUnitListItem> = [
      createUnitItem({
        id: UNIT_UUID_1,
        title: '第10话',
        sortHint: 0,
        suggestedMeta: { workTitle: nfdTitle, author: '星野' },
        flaggedCount: 2,
        totalSize: 2048,
        expiresAt: '2026-12-10T00:00:00.000Z',
        createdAt: '2026-12-08T01:00:00.000Z',
      }),
      createUnitItem({
        id: UNIT_UUID_2,
        title: '第2话',
        sortHint: 0,
        suggestedMeta: { workTitle: nfcTitle, group: '九九组' },
        flaggedCount: 1,
        totalSize: 1024,
        expiresAt: '2026-12-09T00:00:00.000Z',
        createdAt: '2026-12-08T02:00:00.000Z',
      }),
      createUnitItem({
        id: UNIT_UUID_3,
        title: '第一章',
        workId: 88,
        workTitle: '冬日茶话会',
        contentType: ContentType.Novel,
        wordCount: 1234,
        createdAt: '2026-12-08T05:00:00.000Z',
      }),
      createUnitItem({
        id: UNIT_UUID_4,
        title: '第二章',
        workId: 88,
        workTitle: '冬日茶话会',
        contentType: ContentType.Novel,
        wordCount: 2500,
        createdAt: '2026-12-08T04:00:00.000Z',
      }),
      createUnitItem({
        id: UNIT_UUID_5,
        title: '散装番外',
        suggestedMeta: null,
        createdAt: '2026-12-08T00:30:00.000Z',
      }),
    ];

    const clusters = groupStagingUnitsIntoClusters(items);
    expect(clusters).toHaveLength(3);

    const [firstCluster, secondCluster, thirdCluster] = clusters;
    expect(firstCluster?.bound).toBe(true);
    expect(firstCluster?.workId).toBe(88);
    expect(firstCluster?.isUnclassified).toBe(false);
    expect(firstCluster?.displayTitle).toBe('冬日茶话会');
    expect(firstCluster?.units.map((u) => u.title)).toEqual(['第一章', '第二章']);

    expect(secondCluster?.bound).toBe(false);
    expect(secondCluster?.isUnclassified).toBe(false);
    expect(secondCluster?.displayTitle).toBe(nfcTitle);
    expect(secondCluster?.units.map((u) => u.title)).toEqual(['第2话', '第10话']);
    expect(secondCluster?.totalFlaggedCount).toBe(3);
    expect(secondCluster?.totalSize).toBe(3072);
    expect(secondCluster?.earliestExpiresAt).toBe('2026-12-09T00:00:00.000Z');
    expect(secondCluster?.suggestedMeta).toEqual({
      workTitle: nfdTitle,
      author: '星野',
      group: '九九组',
      rawSourceName: undefined,
    });

    expect(thirdCluster?.bound).toBe(false);
    expect(thirdCluster?.isUnclassified).toBe(true);
    expect(thirdCluster?.displayTitle).toBe('未识别作品');

    const orderedIds = flattenClusterUnitIds(clusters);
    expect(orderedIds).toEqual([UNIT_UUID_3, UNIT_UUID_4, UNIT_UUID_2, UNIT_UUID_1, UNIT_UUID_5]);
    expect(resolveAdjacentUnitId(orderedIds, UNIT_UUID_3, 'prev')).toBeNull();
    expect(resolveAdjacentUnitId(orderedIds, UNIT_UUID_3, 'next')).toBe(UNIT_UUID_4);
    expect(resolveAdjacentUnitId(orderedIds, UNIT_UUID_4, 'next')).toBe(UNIT_UUID_2);
    expect(resolveAdjacentUnitId(orderedIds, UNIT_UUID_5, 'next')).toBeNull();
    expect(resolveAdjacentUnitId(orderedIds, null, 'next')).toBe(UNIT_UUID_3);
    expect(resolveAdjacentUnitId([], UNIT_UUID_1, 'next')).toBeNull();

    expect(
      compareStagingUnits(
        createUnitItem({ id: UNIT_UUID_2, title: '同题', sortHint: 1 }),
        createUnitItem({ id: UNIT_UUID_1, title: '同题', sortHint: 1 }),
      ),
    ).toBeGreaterThan(0);

    expect(
      formatStagingUnitSize({ contentType: ContentType.Manga, keptCount: 18, wordCount: null }),
    ).toBe('18 页');
    expect(
      formatStagingUnitSize({ contentType: ContentType.Novel, keptCount: 1, wordCount: 3200 }),
    ).toBe('3,200 字');
  });
});

describe('staging expiry, prefill and error helpers', () => {
  it('按 0h / 6h / 48h 阈值精确分级有效期', () => {
    const now = Date.parse('2026-12-08T00:00:00.000Z');

    expect(describeStagingExpiry('2026-12-07T23:00:00.000Z', now)).toEqual({
      expired: true,
      urgent: true,
      tone: 'danger',
      label: '已过期',
    });
    expect(describeStagingExpiry('2026-12-08T00:30:00.000Z', now)).toEqual({
      expired: false,
      urgent: true,
      tone: 'danger',
      label: '剩余不足 1 小时',
    });
    expect(describeStagingExpiry('2026-12-08T04:00:00.000Z', now)).toEqual({
      expired: false,
      urgent: true,
      tone: 'danger',
      label: '剩余 4 小时',
    });
    expect(describeStagingExpiry('2026-12-09T12:00:00.000Z', now)).toEqual({
      expired: false,
      urgent: true,
      tone: 'warning',
      label: '剩余 36 小时',
    });
    expect(describeStagingExpiry('2026-12-15T00:00:00.000Z', now)).toEqual({
      expired: false,
      urgent: false,
      tone: 'neutral',
      label: '剩余 7 天',
    });
  });

  it('建书预填安全归一化并截断超长书名/作者/汉化组字段', () => {
    const prefilled = buildPrefilledWorkFormValues(ContentType.Manga, {
      workTitle: '拾'.repeat(WORK_TITLE_MAX_LENGTH + 10),
      author: '星'.repeat(WORK_AUTHOR_MAX_LENGTH + 5),
      group: '组'.repeat(WORK_GROUP_MAX_LENGTH + 5),
    });

    expect(prefilled.contentType).toBe(ContentType.Manga);
    expect(prefilled.title).toHaveLength(WORK_TITLE_MAX_LENGTH);
    expect(prefilled.author).toHaveLength(WORK_AUTHOR_MAX_LENGTH);
    expect(prefilled.group).toHaveLength(WORK_GROUP_MAX_LENGTH);

    const empty = buildPrefilledWorkFormValues(ContentType.Novel, null);
    expect(empty.title).toBe('');
    expect(empty.contentType).toBe(ContentType.Novel);
  });

  it('精确分类 409 冲突、410 过期与普通错误，并按精确 queryKey 失效暂存与关联作品缓存', () => {
    const conflictError = createORPCErrorFromJson({
      defined: true,
      code: 'UPLOAD_STATE_CONFLICT',
      message: 'UPLOAD_STATE_CONFLICT',
      data: undefined,
    });
    const expiredError = createORPCErrorFromJson({
      defined: true,
      code: 'STAGING_UNIT_EXPIRED',
      message: APP_ERRORS.STAGING_UNIT_EXPIRED.message,
      data: undefined,
    });

    expect(isStagingConflictError(conflictError)).toBe(true);
    expect(isStagingExpiredError(conflictError)).toBe(false);
    expect(classifyStagingSaveError(conflictError, '默认失败')).toMatchObject({
      kind: 'conflict',
      isSessionInvalidated: false,
    });

    expect(isStagingExpiredError(expiredError)).toBe(true);
    expect(classifyStagingSaveError(expiredError, '默认失败')).toMatchObject({
      kind: 'expired',
      isSessionInvalidated: false,
    });

    expect(classifyStagingSaveError(new Error('网络断开'), '默认失败')).toEqual({
      kind: 'error',
      message: '网络断开',
      isSessionInvalidated: false,
    });

    expect(STAGING_STATUS_OPTIONS.map((option) => option.value)).toEqual(
      Object.keys(STAGING_STATUS_META),
    );

    const clientWithoutWork = new QueryClient();
    const spyWithoutWork = vi.spyOn(clientWithoutWork, 'invalidateQueries');
    invalidateStagingCaches(clientWithoutWork);
    expect(spyWithoutWork.mock.calls.map(([arg]) => arg?.queryKey)).toEqual([
      orpc.admin.stagingUnits.key(),
    ]);

    const clientWithWork = new QueryClient();
    const spyWithWork = vi.spyOn(clientWithWork, 'invalidateQueries');
    invalidateStagingCaches(clientWithWork, 18);
    const invalidatedKeys = spyWithWork.mock.calls.map(([arg]) => arg?.queryKey);
    expect(invalidatedKeys).toContainEqual(orpc.admin.stagingUnits.key());
    expect(invalidatedKeys).toContainEqual(orpc.admin.works.list.key());
    expect(invalidatedKeys).toContainEqual(
      orpc.admin.works.get.key({ input: { params: { id: 18 } } }),
    );
    expect(invalidatedKeys).toContainEqual(
      orpc.admin.chapters.list.key({ input: { params: { workId: 18 } } }),
    );
    expect(invalidatedKeys).toContainEqual(orpc.admin.analytics.pulse.key());
  });
});
