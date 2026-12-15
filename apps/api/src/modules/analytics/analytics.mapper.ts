import { Injectable } from '@nestjs/common';

import { ResourceUrlService } from '#modules/resources/resource-url.service.ts';
import type {
  AdminAnalyticsDateRangeQuery,
  AnalyticsDay,
  AnalyticsHotKeyword,
  AnalyticsMetrics,
  AnalyticsOverviewOutput,
  AnalyticsWorkDay,
  AnalyticsWorkDetailOutput,
  AnalyticsWorkRankItem,
} from '@moelian/contracts/admin';
import { DAY_MS, formatSiteDate, siteDayRange } from '@moelian/contracts/common';

import type {
  AnalyticsWorkHeader,
  DailyMetricRow,
  MetricRow,
  StaySummary,
  WorkRankRow,
} from './analytics.repository.ts';

const createEmptyMetrics = (): AnalyticsMetrics => ({
  detailViews: 0,
  chapterViews: 0,
  completions: 0,
  attempts: 0,
  completedAttempts: 0,
  completionRate: null,
  shareClicks: 0,
  quoteClicks: 0,
});

const groupRows = <T, K>(rows: Array<T>, keyOf: (row: T) => K): Map<K, Array<T>> => {
  const grouped = new Map<K, Array<T>>();
  for (const row of rows) {
    const key = keyOf(row);
    const bucket = grouped.get(key);
    if (bucket) {
      bucket.push(row);
    } else {
      grouped.set(key, [row]);
    }
  }
  return grouped;
};

@Injectable()
export class AnalyticsMapper {
  constructor(private readonly resourceUrlService: ResourceUrlService) {}

  aggregateMetrics(rows: Array<MetricRow>): AnalyticsMetrics {
    const total = createEmptyMetrics();
    for (const row of rows) {
      total.detailViews += row.detailViews;
      total.chapterViews += row.chapterViews;
      total.completions += row.completions;
      total.attempts += row.attempts;
      total.completedAttempts += row.completedAttempts;
      total.shareClicks += row.shareClicks;
      total.quoteClicks += row.quoteClicks;
    }
    total.completionRate = total.attempts > 0 ? total.completedAttempts / total.attempts : null;
    return total;
  }

  buildWorkTrend(
    query: AdminAnalyticsDateRangeQuery,
    rows: Array<DailyMetricRow>,
  ): Array<AnalyticsWorkDay> {
    const { start, end } = siteDayRange(query.start, query.end);
    const rowsByDate = groupRows(rows, (row) => row.date);
    const result: Array<AnalyticsWorkDay> = [];
    for (let time = start.getTime(); time < end.getTime(); time += DAY_MS) {
      const date = formatSiteDate(time);
      result.push({
        date,
        ...this.aggregateMetrics(rowsByDate.get(date) ?? []),
      });
    }
    return result;
  }

  buildOverviewTrend(
    query: AdminAnalyticsDateRangeQuery,
    rows: Array<DailyMetricRow>,
    staySummary: StaySummary,
  ): Array<AnalyticsDay> {
    return this.buildWorkTrend(query, rows).map((day) =>
      Object.assign(day, {
        averageStayMs: staySummary.dailyAverageStayMs.get(day.date) ?? null,
      }),
    );
  }

  toOverviewOutput(
    query: AdminAnalyticsDateRangeQuery,
    rows: Array<DailyMetricRow>,
    staySummary: StaySummary,
    hotKeywords: Array<AnalyticsHotKeyword>,
    classificationCount: number,
  ): AnalyticsOverviewOutput {
    return {
      overview: {
        ...this.aggregateMetrics(rows),
        averageStayMs: staySummary.averageStayMs,
      },
      trend: this.buildOverviewTrend(query, rows, staySummary),
      hotKeywords,
      classificationCount,
    };
  }

  toWorkDetailOutput(
    query: AdminAnalyticsDateRangeQuery,
    work: AnalyticsWorkHeader,
    rows: Array<DailyMetricRow>,
  ): AnalyticsWorkDetailOutput {
    return {
      work: {
        id: work.id,
        title: work.title,
        contentType: work.content_type,
        lengthType: work.length_type,
        ...this.aggregateMetrics(rows),
      },
      trend: this.buildWorkTrend(query, rows),
    };
  }

  toWorkRankItem(row: WorkRankRow): AnalyticsWorkRankItem {
    const { coverKey, ...rest } = row;
    return {
      ...rest,
      coverUrl: this.resourceUrlService.resolveOptionalUrl(coverKey ? { key: coverKey } : null),
    };
  }
}
