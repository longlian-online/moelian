import { Injectable } from '@nestjs/common';

import type {
  AdminAnalyticsQuery,
  AnalyticsDay,
  AnalyticsMetrics,
  AnalyticsOverviewOutput,
  AnalyticsWorkDetailOutput,
  AnalyticsWorkRankItem,
} from '@moelian/contracts/admin';
import { DAY_MS, formatBeijingDate, ResourceType } from '@moelian/contracts/common';
import type { Prisma } from '@moelian/db';

import { ResourceUrlService } from '../resources/resource-url.service.ts';
import { analyticsBounds } from './analytics.repository.ts';
import type { DailyMetricRow, MetricRow, StayRow, WorkRankRow } from './analytics.repository.ts';

export const ANALYTICS_WORK_SELECT = {
  id: true,
  title: true,
  content_type: true,
} satisfies Prisma.WorkSelect;

export type AnalyticsWorkHeader = Prisma.WorkGetPayload<{
  select: typeof ANALYTICS_WORK_SELECT;
}>;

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

const groupRows = <T, K>(rows: ReadonlyArray<T>, keyOf: (row: T) => K): Map<K, Array<T>> => {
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

  aggregateMetrics(rows: ReadonlyArray<MetricRow>): AnalyticsMetrics {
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

  computeAverageStayMs(rows: ReadonlyArray<StayRow>): number | null {
    const visits = new Map<string, number>();
    for (const row of rows) {
      if (row.durationMs > 0) {
        visits.set(row.visitId, (visits.get(row.visitId) ?? 0) + row.durationMs);
      }
    }
    if (visits.size === 0) return null;
    let sum = 0;
    for (const duration of visits.values()) {
      sum += duration;
    }
    return sum / visits.size;
  }

  buildTrend(
    query: AdminAnalyticsQuery,
    rows: ReadonlyArray<DailyMetricRow>,
    stays: ReadonlyArray<StayRow> = [],
  ): Array<AnalyticsDay> {
    const { start, end } = analyticsBounds(query);
    const rowsByDate = groupRows(rows, (row) => row.date);
    const staysByDate = groupRows(stays, (row) => row.date);
    const result: Array<AnalyticsDay> = [];
    for (let time = start.getTime(); time < end.getTime(); time += DAY_MS) {
      const date = formatBeijingDate(new Date(time));
      result.push({
        date,
        ...this.aggregateMetrics(rowsByDate.get(date) ?? []),
        averageStayMs: this.computeAverageStayMs(staysByDate.get(date) ?? []),
      });
    }
    return result;
  }

  toOverviewOutput(
    query: AdminAnalyticsQuery,
    rows: ReadonlyArray<DailyMetricRow>,
    stays: ReadonlyArray<StayRow>,
  ): AnalyticsOverviewOutput {
    return {
      overview: {
        ...this.aggregateMetrics(rows),
        averageStayMs: this.computeAverageStayMs(stays),
      },
      trend: this.buildTrend(query, rows, stays),
    };
  }

  toWorkDetailOutput(
    query: AdminAnalyticsQuery,
    work: AnalyticsWorkHeader,
    rows: ReadonlyArray<DailyMetricRow>,
  ): AnalyticsWorkDetailOutput {
    return {
      work: {
        id: work.id,
        title: work.title,
        contentType: work.content_type,
        ...this.aggregateMetrics(rows),
      },
      trend: this.buildTrend(query, rows),
    };
  }

  toWorkRankItem(row: WorkRankRow): AnalyticsWorkRankItem {
    const { coverKey, ...rest } = row;
    return {
      ...rest,
      coverUrl: coverKey
        ? this.resourceUrlService.resolveUrl({ key: coverKey }, ResourceType.Cover)
        : null,
    };
  }
}
