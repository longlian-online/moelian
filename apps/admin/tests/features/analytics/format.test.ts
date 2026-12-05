import { describe, expect, it } from 'vitest';

import {
  clampCompletionRatePercent,
  formatCompletionRate,
  formatMetricCount,
  formatShortSiteDate,
  formatStayAxisTick,
  formatStayDuration,
  hasEngagementTrendActivity,
  hasReadingTrendActivity,
  hasStayActivity,
  hasTrendActivity,
} from '@/features/analytics/format';

describe('formatStayDuration & formatStayAxisTick', () => {
  it('按毫秒区间精确格式化 null、秒、分与小时时长及坐标轴刻度', () => {
    expect(formatStayDuration(null)).toBe('-');
    expect(formatStayDuration(-100)).toBe('-');
    expect(formatStayDuration(Number.NaN)).toBe('-');
    expect(formatStayDuration(0)).toBe('0.0 秒');
    expect(formatStayDuration(12_340)).toBe('12.3 秒');
    expect(formatStayDuration(59_999)).toBe('60.0 秒');
    expect(formatStayDuration(60_000)).toBe('1min0s');
    expect(formatStayDuration(125_400)).toBe('2min5s');
    expect(formatStayDuration(3_665_000)).toBe('1h1min5s');

    expect(formatStayAxisTick(0)).toBe('0s');
    expect(formatStayAxisTick(45_000)).toBe('45s');
    expect(formatStayAxisTick(90_000)).toBe('1.5m');
    expect(formatStayAxisTick(120_000)).toBe('2m');
  });
});

describe('formatCompletionRate & clampCompletionRatePercent', () => {
  it('处理 null、合法小数与越界数值', () => {
    expect(formatCompletionRate(null)).toBe('-');
    expect(formatCompletionRate(Number.NaN)).toBe('-');
    expect(formatCompletionRate(0)).toBe('0.0%');
    expect(formatCompletionRate(0.7568)).toBe('75.7%');
    expect(formatCompletionRate(1)).toBe('100.0%');
    expect(formatCompletionRate(1.5)).toBe('100.0%');
    expect(formatCompletionRate(-0.2)).toBe('0.0%');

    expect(clampCompletionRatePercent(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampCompletionRatePercent(0.42)).toBe(42);
  });
});

describe('formatMetricCount & formatShortSiteDate', () => {
  it('按中文千分位格式化计数并截短站点日期', () => {
    expect(formatMetricCount(0)).toBe('0');
    expect(formatMetricCount(-5)).toBe('0');
    expect(formatMetricCount(12_345)).toBe('12,345');
    expect(formatShortSiteDate('2026-12-06')).toBe('12-06');
    expect(formatShortSiteDate('12-06')).toBe('12-06');
  });
});

describe('trend activity predicates', () => {
  const zeroDay = {
    detailViews: 0,
    chapterViews: 0,
    completions: 0,
    completionRate: null,
    shareClicks: 0,
    quoteClicks: 0,
  };

  it('区分总趋势、阅读三线趋势与互动/完读率趋势的空态判定', () => {
    expect(hasTrendActivity([])).toBe(false);
    expect(hasTrendActivity([zeroDay])).toBe(false);
    expect(hasTrendActivity([zeroDay, { ...zeroDay, detailViews: 1 }])).toBe(true);
    expect(hasTrendActivity([zeroDay, { ...zeroDay, quoteClicks: 2 }])).toBe(true);

    expect(hasReadingTrendActivity([zeroDay, { ...zeroDay, shareClicks: 5 }])).toBe(false);
    expect(hasReadingTrendActivity([zeroDay, { ...zeroDay, chapterViews: 1 }])).toBe(true);

    expect(hasEngagementTrendActivity([zeroDay], false)).toBe(false);
    expect(hasEngagementTrendActivity([{ ...zeroDay, quoteClicks: 3 }], false)).toBe(false);
    expect(hasEngagementTrendActivity([{ ...zeroDay, quoteClicks: 3 }], true)).toBe(true);
    expect(hasEngagementTrendActivity([{ ...zeroDay, completionRate: 0.5 }], false)).toBe(true);
  });

  it('按 averageStayMs 是否存在有效正值判定停留趋势活动', () => {
    expect(hasStayActivity([])).toBe(false);
    expect(hasStayActivity([{ averageStayMs: null }, { averageStayMs: 0 }])).toBe(false);
    expect(hasStayActivity([{ averageStayMs: null }, { averageStayMs: 12_000 }])).toBe(true);
  });
});
