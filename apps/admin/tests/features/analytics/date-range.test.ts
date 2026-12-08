import { describe, expect, it } from 'vitest';

import {
  AnalyticsDatePresetSchema,
  getRecentSiteDateRange,
  resolveAnalyticsDateRange,
  toNormalizedDateSearchPatch,
  validateCustomDateRange,
} from '@/features/analytics/date-range';
import { buildWorkAnalyticsLinkSearch, OverviewSearchSchema } from '@/features/overview/search';

describe('getRecentSiteDateRange', () => {
  it('按站点 Asia/Shanghai 时区跨 UTC 日界线正确计算 7 天与 30 天闭区间', () => {
    // 2026-12-04T16:30:00Z 对应北京时间 2026-12-05 00:30:00
    const acrossUtcMidnight = new Date('2026-12-04T16:30:00.000Z');
    expect(getRecentSiteDateRange(7, acrossUtcMidnight)).toEqual({
      start: '2026-11-29',
      end: '2026-12-05',
    });
    expect(getRecentSiteDateRange(30, acrossUtcMidnight)).toEqual({
      start: '2026-11-06',
      end: '2026-12-05',
    });

    // 2026-12-04T15:59:59Z 仍属北京时间 2026-12-04 23:59:59
    const beforeSiteMidnight = new Date('2026-12-04T15:59:59.000Z');
    expect(getRecentSiteDateRange(7, beforeSiteMidnight)).toEqual({
      start: '2026-11-28',
      end: '2026-12-04',
    });
  });
});

describe('validateCustomDateRange', () => {
  it('校验合法起止日期并允许单日与最长 366 天闭区间', () => {
    expect(validateCustomDateRange('2026-12-01', '2026-12-01')).toEqual({
      valid: true,
      start: '2026-12-01',
      end: '2026-12-01',
    });
    expect(validateCustomDateRange('2026-01-01', '2026-12-31')).toEqual({
      valid: true,
      start: '2026-01-01',
      end: '2026-12-31',
    });
  });

  it('拦截缺失日期、非法格式、倒挂区间与超过 366 天的区间', () => {
    expect(validateCustomDateRange('', '2026-12-05')).toEqual({
      valid: false,
      message: '请选择完整的开始和结束日期',
    });
    expect(validateCustomDateRange('2026-02-30', '2026-03-01')).toEqual({
      valid: false,
      message: '日期无效',
    });
    expect(validateCustomDateRange('2026-12-10', '2026-12-05')).toEqual({
      valid: false,
      message: '开始日期不能晚于结束日期',
    });
    expect(validateCustomDateRange('2025-01-01', '2026-01-02')).toEqual({
      valid: false,
      message: '最多查询 366 天',
    });
  });
});

describe('resolveAnalyticsDateRange & link helpers', () => {
  const fixedNow = new Date('2026-12-05T02:00:00.000Z');

  it('解析 7d、30d 与合法 custom 预设，custom 非法时静默回落 7d', () => {
    expect(resolveAnalyticsDateRange({ preset: '7d' }, fixedNow)).toEqual({
      preset: '7d',
      start: '2026-11-29',
      end: '2026-12-05',
    });
    expect(resolveAnalyticsDateRange({ preset: '30d' }, fixedNow)).toEqual({
      preset: '30d',
      start: '2026-11-06',
      end: '2026-12-05',
    });
    const customRange = resolveAnalyticsDateRange(
      { preset: 'custom', start: '2026-11-01', end: '2026-11-15' },
      fixedNow,
    );
    expect(customRange).toEqual({
      preset: 'custom',
      start: '2026-11-01',
      end: '2026-11-15',
    });

    expect(buildWorkAnalyticsLinkSearch(customRange)).toMatchObject({
      tab: 'analytics',
      preset: 'custom',
      start: '2026-11-01',
      end: '2026-11-15',
    });
    expect(
      toNormalizedDateSearchPatch({ preset: '7d', start: '2026-11-29', end: '2026-12-05' }),
    ).toEqual({
      preset: '7d',
      start: undefined,
      end: undefined,
    });

    expect(resolveAnalyticsDateRange({ preset: 'custom' }, fixedNow)).toEqual({
      preset: '7d',
      start: '2026-11-29',
      end: '2026-12-05',
    });
    expect(
      resolveAnalyticsDateRange(
        { preset: 'custom', start: '2026-12-10', end: '2026-12-05' },
        fixedNow,
      ),
    ).toEqual({
      preset: '7d',
      start: '2026-11-29',
      end: '2026-12-05',
    });
  });
});

describe('OverviewSearchSchema', () => {
  it('锁定日期预设枚举并保留合法查询参数，畸形参数安全容错回落', () => {
    expect(AnalyticsDatePresetSchema.options).toEqual(['7d', '30d', 'custom']);
    expect(OverviewSearchSchema.parse({})).toEqual({
      preset: '7d',
      start: undefined,
      end: undefined,
      contentType: undefined,
      lengthType: undefined,
      sort: undefined,
      order: undefined,
      page: undefined,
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
      }),
    ).toEqual({
      preset: '7d',
      start: undefined,
      end: undefined,
      contentType: undefined,
      lengthType: undefined,
      sort: undefined,
      order: undefined,
      page: undefined,
    });
  });
});
