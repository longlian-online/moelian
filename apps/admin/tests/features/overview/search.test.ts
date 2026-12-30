import { describe, expect, it } from 'vitest';

import { AnalyticsDatePresetSchema } from '@/features/analytics/date-range';
import {
  buildWorkAnalyticsLinkSearch,
  OVERVIEW_SEARCH_DEFAULTS,
  OverviewSearchSchema,
} from '@/features/overview/search';

describe('OverviewSearchSchema & buildWorkAnalyticsLinkSearch', () => {
  it('锁定日期预设枚举与非空默认值，并在畸形查询参数时安全容错回落', () => {
    expect(AnalyticsDatePresetSchema.options).toEqual(['7d', '30d', 'custom']);
    expect(OVERVIEW_SEARCH_DEFAULTS).toEqual({
      preset: '7d',
      sort: 'chapterViews',
      order: 'desc',
      page: 1,
      rankingView: 'reads',
      hotPeriod: 'day',
    });

    expect(OverviewSearchSchema.parse({})).toEqual({
      preset: '7d',
      start: undefined,
      end: undefined,
      contentType: undefined,
      lengthType: undefined,
      sort: 'chapterViews',
      order: 'desc',
      page: 1,
      rankingView: 'reads',
      hotPeriod: 'day',
    });

    expect(
      OverviewSearchSchema.parse({
        preset: 'custom',
        start: '2026-11-01',
        end: '2026-11-20',
        contentType: 'Novel',
        lengthType: 'Long',
        sort: 'completionRate',
        order: 'asc',
        page: '3',
        rankingView: 'hot',
        hotPeriod: 'month',
      }),
    ).toEqual({
      preset: 'custom',
      start: '2026-11-01',
      end: '2026-11-20',
      contentType: 'Novel',
      lengthType: 'Long',
      sort: 'completionRate',
      order: 'asc',
      page: 3,
      rankingView: 'hot',
      hotPeriod: 'month',
    });

    expect(
      OverviewSearchSchema.parse({
        preset: '90d',
        start: 'not-a-date',
        end: '2026-02-30',
        contentType: 'Audio',
        lengthType: 'Huge',
        sort: 'unknown',
        order: 'sideways',
        page: '-2',
        rankingView: 'invalid',
        hotPeriod: 'year',
      }),
    ).toEqual({
      preset: '7d',
      start: undefined,
      end: undefined,
      contentType: undefined,
      lengthType: undefined,
      sort: 'chapterViews',
      order: 'desc',
      page: 1,
      rankingView: 'reads',
      hotPeriod: 'day',
    });
  });

  it('将解析后的日期区间转换为作品工作室阅读数据 Tab 链接参数', () => {
    expect(
      buildWorkAnalyticsLinkSearch({
        preset: 'custom',
        start: '2026-11-01',
        end: '2026-11-15',
      }),
    ).toMatchObject({
      tab: 'analytics',
      preset: 'custom',
      start: '2026-11-01',
      end: '2026-11-15',
    });

    expect(
      buildWorkAnalyticsLinkSearch({
        preset: '7d',
        start: '2026-11-29',
        end: '2026-12-05',
      }),
    ).toMatchObject({
      tab: 'analytics',
      preset: '7d',
      start: undefined,
      end: undefined,
    });
  });
});
