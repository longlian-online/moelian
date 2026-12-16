import { describe, expect, it } from 'vitest';

import {
  clampCompletionRatePercent,
  formatCompletionRate,
  formatMetricCount,
  formatShortSiteDate,
  hasEngagementTrendActivity,
  hasReadingTrendActivity,
} from '@/features/analytics/format';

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

  it('区分阅读三线趋势与互动/完读率趋势的空态判定', () => {
    expect(hasReadingTrendActivity([zeroDay, { ...zeroDay, shareClicks: 5 }])).toBe(false);
    expect(hasReadingTrendActivity([zeroDay, { ...zeroDay, chapterViews: 1 }])).toBe(true);

    expect(hasEngagementTrendActivity([zeroDay], false)).toBe(false);
    expect(hasEngagementTrendActivity([{ ...zeroDay, quoteClicks: 3 }], false)).toBe(false);
    expect(hasEngagementTrendActivity([{ ...zeroDay, quoteClicks: 3 }], true)).toBe(true);
    expect(hasEngagementTrendActivity([{ ...zeroDay, completionRate: 0.5 }], false)).toBe(true);
  });
});
