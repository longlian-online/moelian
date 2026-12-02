import { Inject, Injectable } from '@nestjs/common';

import type {
  AdminAnalyticsChaptersQuery,
  AdminAnalyticsQuery,
  AdminAnalyticsWorksQuery,
  AnalyticsOverviewOutput,
  AnalyticsWorkChaptersOutput,
  AnalyticsWorkDetailOutput,
  AnalyticsWorksOutput,
} from '@moelian/contracts/admin';
import type { DbClient } from '@moelian/db';

import { DB_CLIENT } from '../../infra/db/db.tokens.ts';
import { AppError } from '../../infra/errors/app-error.ts';
import { ANALYTICS_WORK_SELECT, AnalyticsMapper } from './analytics.mapper.ts';
import { AnalyticsRepository } from './analytics.repository.ts';
import type { WorkVisitCount } from './analytics.repository.ts';

export type { WorkVisitCount };

@Injectable()
export class AnalyticsQueryService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly repository: AnalyticsRepository,
    private readonly mapper: AnalyticsMapper,
  ) {}

  async getOverview(query: AdminAnalyticsQuery): Promise<AnalyticsOverviewOutput> {
    const [rows, stays] = await Promise.all([
      this.repository.queryDailyMetricRows(query),
      this.repository.queryStayRows(query),
    ]);
    return this.mapper.toOverviewOutput(query, rows, stays);
  }

  async getWorks(query: AdminAnalyticsWorksQuery): Promise<AnalyticsWorksOutput> {
    const [rows, total] = await Promise.all([
      this.repository.queryWorkRankPage(query),
      this.db.work.count({
        where: {
          deleted_at: null,
          ...(query.contentType !== undefined ? { content_type: query.contentType } : {}),
        },
      }),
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
      this.findWorkForAnalytics(query, workId),
      this.repository.queryDailyMetricRows(query, workId),
    ]);
    if (!work) {
      throw new AppError('NOT_FOUND');
    }
    return this.mapper.toWorkDetailOutput(query, work, rows);
  }

  async getWorkChapters(
    query: AdminAnalyticsChaptersQuery,
    workId: number,
  ): Promise<AnalyticsWorkChaptersOutput> {
    const work = await this.findWorkForAnalytics(query, workId);
    if (!work) {
      throw new AppError('NOT_FOUND');
    }
    const [items, total] = await Promise.all([
      this.repository.queryChapterRankPage(query, workId),
      this.db.chapter.count({
        where: { work_id: workId, deleted_at: null },
      }),
    ]);
    return { items, total };
  }

  async workVisitCounts(workIds: ReadonlyArray<number>): Promise<Map<number, WorkVisitCount>> {
    return this.repository.cumulativeWorkVisits(workIds);
  }

  async chapterVisitCounts(chapterIds: ReadonlyArray<number>): Promise<Map<number, number>> {
    return this.repository.cumulativeChapterVisits(chapterIds);
  }

  private async findWorkForAnalytics(query: AdminAnalyticsQuery, id: number) {
    return this.db.work.findFirst({
      where: {
        id,
        deleted_at: null,
        ...(query.contentType !== undefined ? { content_type: query.contentType } : {}),
      },
      select: ANALYTICS_WORK_SELECT,
    });
  }
}
