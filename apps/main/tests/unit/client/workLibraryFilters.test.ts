import { describe, expect, it, vi } from 'vitest';

import { ContentType, LengthType, PublicWorkSort, SerialStatus } from '@moelian/contracts/common';
import type { PublicApiClient } from '~/composables/usePublicApi';
import {
  buildWorkLibraryQuery,
  hasActiveWorkLibraryFilters,
  hasNonCanonicalWorkLibraryQuery,
  parseWorkLibraryQuery,
  WORK_LENGTH_OPTIONS,
} from '~/utils/workLibraryFilters';
import { fetchWorkPage, PUBLIC_WORK_PAGE_LIMIT } from '~/utils/workList';

describe('workLibraryFilters URL 查询解析与构建', () => {
  it('空查询或非法参数安全回落默认值，且标签自动去重与去空白', () => {
    expect(parseWorkLibraryQuery({})).toEqual({
      sortType: PublicWorkSort.UPDATE,
      lengthType: undefined,
      serialStatus: undefined,
      tags: [],
      key: '',
      page: 1,
    });

    expect(
      parseWorkLibraryQuery({
        sort: 'INVALID',
        length: 'Huge',
        status: 'Paused',
        tags: [' 校园 ', '', '校园', '日常', null],
        key: '星光',
        page: '0',
      }),
    ).toEqual({
      sortType: PublicWorkSort.UPDATE,
      lengthType: undefined,
      serialStatus: undefined,
      tags: ['校园', '日常'],
      key: '星光',
      page: 1,
    });

    expect(parseWorkLibraryQuery({ page: 'abc' }).page).toBe(1);
    expect(parseWorkLibraryQuery({ page: '-3' }).page).toBe(1);
    expect(parseWorkLibraryQuery({ page: '3' }).page).toBe(3);
  });

  it('变更筛选或排序自动重置页码回第 1 页，仅翻页时保留筛选条件且省略默认值', () => {
    const withFilters = buildWorkLibraryQuery(
      { page: '4', utm_source: 'share' },
      {
        sortType: PublicWorkSort.PUBLISH,
        lengthType: LengthType.Medium,
        serialStatus: SerialStatus.Completed,
        tags: ['校园', 'HE'],
      },
    );
    expect(withFilters).toEqual({
      utm_source: 'share',
      sort: 'PUBLISH',
      length: 'Medium',
      status: 'Completed',
      tags: ['校园', 'HE'],
      key: undefined,
      page: undefined,
    });

    const page2 = buildWorkLibraryQuery(
      { sort: 'PUBLISH', length: 'Medium', status: 'Completed', tags: ['校园', 'HE'] },
      { page: 2 },
    );
    expect(page2).toEqual({
      sort: 'PUBLISH',
      length: 'Medium',
      status: 'Completed',
      tags: ['校园', 'HE'],
      key: undefined,
      page: '2',
    });

    const resetOnStatusChange = buildWorkLibraryQuery(
      { sort: 'PUBLISH', length: 'Medium', status: 'Completed', page: '3' },
      { serialStatus: null },
    );
    expect(resetOnStatusChange).toEqual({
      sort: 'PUBLISH',
      length: 'Medium',
      status: undefined,
      tags: undefined,
      key: undefined,
      page: undefined,
    });

    const backToPage1 = buildWorkLibraryQuery({ page: '2' }, { page: 1 });
    expect(backToPage1.page).toBeUndefined();
  });

  it('准确区分激活筛选与非规范页状态，且漫画与小说篇幅范围提示与口径一致', () => {
    const canonical = parseWorkLibraryQuery({});
    expect(hasActiveWorkLibraryFilters(canonical)).toBe(false);
    expect(hasNonCanonicalWorkLibraryQuery(canonical)).toBe(false);

    const publishSorted = parseWorkLibraryQuery({ sort: 'PUBLISH' });
    expect(hasActiveWorkLibraryFilters(publishSorted)).toBe(false);
    expect(hasNonCanonicalWorkLibraryQuery(publishSorted)).toBe(true);

    const pageTwo = parseWorkLibraryQuery({ page: '2' });
    expect(hasActiveWorkLibraryFilters(pageTwo)).toBe(false);
    expect(hasNonCanonicalWorkLibraryQuery(pageTwo)).toBe(true);

    const filtered = parseWorkLibraryQuery({ length: 'Short', status: 'Completed' });
    expect(hasActiveWorkLibraryFilters(filtered)).toBe(true);
    expect(hasNonCanonicalWorkLibraryQuery(filtered)).toBe(true);

    expect(WORK_LENGTH_OPTIONS.manga.map((item) => item.rangeHint)).toEqual([
      '<100页',
      '100–499页',
      '≥500页',
    ]);
    expect(WORK_LENGTH_OPTIONS.novel.map((item) => item.rangeHint)).toEqual([
      '<3万字',
      '3–12万字',
      '≥12万字',
    ]);
  });

  it('fetchWorkPage 透传 lengthType、serialStatus、sortType 与分页参数', async () => {
    const list = vi.fn<PublicApiClient['works']['list']>().mockResolvedValue({
      items: [],
      total: 0,
    });
    const fakeClient = { works: { list } } as unknown as PublicApiClient;

    await fetchWorkPage(fakeClient, {
      page: 2,
      limit: PUBLIC_WORK_PAGE_LIMIT,
      contentType: ContentType.Novel,
      lengthType: LengthType.Long,
      serialStatus: SerialStatus.Completed,
      tags: [' 校园 ', ''],
      tagMatchMode: 'ALL',
      sortType: PublicWorkSort.PUBLISH,
      key: '  雨夜  ',
    });

    expect(list).toHaveBeenCalledWith(
      {
        query: {
          page: 2,
          limit: 24,
          contentType: ContentType.Novel,
          lengthType: LengthType.Long,
          serialStatus: SerialStatus.Completed,
          key: '雨夜',
          tags: ['校园'],
          tagMatchMode: 'ALL',
          sortType: PublicWorkSort.PUBLISH,
        },
      },
      undefined,
    );
  });
});
