import { Injectable } from '@nestjs/common';

import type {
  AdminAnalyticsChaptersQuery,
  AdminAnalyticsQuery,
  AdminAnalyticsWorksQuery,
  AnalyticsOverviewOutput,
  AnalyticsWorkChaptersOutput,
  AnalyticsWorkDetailOutput,
  AnalyticsWorksOutput,
} from '@moelian/contracts/admin';

import { AppDomainError } from '../../infra/orpc/domain-error.ts';
import { AnalyticsMapper } from './analytics.mapper.ts';
import { AnalyticsRepository } from './analytics.repository.ts';
import type { WorkVisitCount } from './analytics.repository.ts';

@Injectable()
export class AnalyticsQueryService {
  constructor(
    private readonly repository: AnalyticsRepository,
    private readonly mapper: AnalyticsMapper,
  ) {}

  async getOverview(query: AdminAnalyticsQuery): Promise<AnalyticsOverviewOutput> {
    const [rows, stays] = await Promise.all([
      this.repository.queryDailyMetricRows(query),
      this.repository.queryStayRows(query),
    ]);
    return {
      overview: {
        ...this.mapper.aggregateMetrics(rows),
        averageStayMs: this.mapper.computeAverageStayMs(stays),
      },
      trend: this.mapper.buildTrend(query, rows, stays),
    };
  }

  async getWorks(query: AdminAnalyticsWorksQuery): Promise<AnalyticsWorksOutput> {
    const [rows, total] = await Promise.all([
      this.repository.queryWorkRankPage(query),
      this.repository.countWorks(query),
    ]);
    return {
      items: rows.map((row) => this.mapper.toWorkRankItem(row)),
      total,
    };
  }

  async getWorkDetail(
    query: AdminAnalyticsQuery,
    workId: number,
  ): Promise<AnalyticsWorkDetailOutput> {
    const [work, rows] = await Promise.all([
      this.repository.findWorkForAnalytics(query, workId),
      this.repository.queryDailyMetricRows(query, workId),
    ]);
    if (!work) {
      throw new AppDomainError('NOT_FOUND');
    }
    return {
      work: {
        id: work.id,
        title: work.title,
        contentType: work.content_type,
        ...this.mapper.aggregateMetrics(rows),
      },
      trend: this.mapper.buildTrend(query, rows),
    };
  }

  async getWorkChapters(
    query: AdminAnalyticsChaptersQuery,
    workId: number,
  ): Promise<AnalyticsWorkChaptersOutput> {
    const work = await this.repository.findWorkForAnalytics(query, workId);
    if (!work) {
      throw new AppDomainError('NOT_FOUND');
    }
    const [items, total] = await Promise.all([
      this.repository.queryChapterRankPage(query, workId),
      this.repository.countChapters(workId),
    ]);
    return { items, total };
  }

  async workVisitCounts(workIds: ReadonlyArray<number>): Promise<Map<number, WorkVisitCount>> {
    return this.repository.cumulativeWorkVisits(workIds);
  }

  async chapterVisitCounts(chapterIds: ReadonlyArray<number>): Promise<Map<number, number>> {
    return this.repository.cumulativeChapterVisits(chapterIds);
  }
}
