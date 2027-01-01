import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import { AppError } from '#infra/errors/app-error.ts';
import type {
  AdminAnalyticsChaptersQuery,
  AdminAnalyticsDateRangeQuery,
  AdminAnalyticsOverviewQuery,
  AdminAnalyticsRankingsQuery,
  AdminAnalyticsWorksQuery,
  AnalyticsHotRankingsOutput,
  AnalyticsOverviewOutput,
  AnalyticsPulseOutput,
  AnalyticsWorkChaptersOutput,
  AnalyticsWorkDetailOutput,
  AnalyticsWorksOutput,
} from '@moelian/contracts/admin';
import type { ContentType, SortOrder } from '@moelian/contracts/common';
import { DAY_MS, siteDayRange } from '@moelian/contracts/common';
import type { PublicWorkRankingPeriod } from '@moelian/contracts/public';
import type { DbClient } from '@moelian/db';
import { and, countRows, notDeleted, optionalFilters, PublishStatus } from '@moelian/db';

import { siteDayStartOf } from './analytics-rollup.helper.ts';
import { AnalyticsMapper } from './analytics.mapper.ts';
import type { PublicHotRankingRow, WorkVisitCount } from './analytics.repository.ts';
import { ANALYTICS_WORK_FIELDS, AnalyticsRepository } from './analytics.repository.ts';

export type { WorkVisitCount };

@Injectable()
export class AnalyticsQueryService {
  constructor(
    @Inject(DB_CLIENT) private readonly db: DbClient,
    private readonly repository: AnalyticsRepository,
    private readonly mapper: AnalyticsMapper,
  ) {}

  async getOverview(query: AdminAnalyticsOverviewQuery): Promise<AnalyticsOverviewOutput> {
    const { start, end } = siteDayRange(query.start, query.end);
    const [rows, hotKeywords, classificationCount] = await Promise.all([
      this.repository.queryDailyMetricRows(query),
      this.repository.queryHotKeywords(query),
      countRows(
        this.db.orm.public.ReaderClassificationSubmission.where((s) =>
          and(
            s.created_at.gte(start),
            s.created_at.lt(end),
            s.work.some((w) => {
              const conditions = [w.deleted_at.isNull()];
              if (query.contentType !== undefined) {
                conditions.push(w.content_type.eq(query.contentType));
              }
              if (query.lengthType !== undefined) {
                conditions.push(w.length_type.eq(query.lengthType));
              }
              return and(...conditions);
            }),
          ),
        ),
      ),
    ]);
    return this.mapper.toOverviewOutput(query, rows, hotKeywords, classificationCount);
  }

  async getPulse(): Promise<AnalyticsPulseOutput> {
    const groups = await this.db.orm.public.Chapter.with(notDeleted)
      .where((c) =>
        and(
          c.status.eq(PublishStatus.Draft),
          c.product_id.isNotNull(),
          c.work.some({ deleted_at: null }),
        ),
      )
      .groupBy('work_id')
      .aggregate((agg) => ({ count: agg.count() }));
    let readyDraftChapterCount = 0;
    for (const group of groups) {
      readyDraftChapterCount += group.count;
    }
    return {
      readyDraftChapterCount,
      worksWithReadyDraftCount: groups.length,
    };
  }

  async getWorks(query: AdminAnalyticsWorksQuery): Promise<AnalyticsWorksOutput> {
    const [rows, total] = await Promise.all([
      this.repository.queryWorkRankPage(query),
      countRows(
        this.db.orm.public.Work.with(notDeleted).with(
          optionalFilters({
            content_type: query.contentType,
            length_type: query.lengthType,
          }),
        ),
      ),
    ]);
    return {
      items: rows.map((row) => this.mapper.toWorkRankItem(row)),
      total,
    };
  }

  async getWorkDetail(
    query: AdminAnalyticsDateRangeQuery,
    workId: number,
  ): Promise<AnalyticsWorkDetailOutput> {
    const [work, rows] = await Promise.all([
      this.findWorkForAnalytics(workId),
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
    const work = await this.findWorkForAnalytics(workId);
    if (!work) {
      throw new AppError('NOT_FOUND');
    }
    const [items, total] = await Promise.all([
      this.repository.queryChapterRankPage(query, workId),
      countRows(this.db.orm.public.Chapter.where({ work_id: workId }).with(notDeleted)),
    ]);
    return { items, total };
  }

  async workVisitCounts(workIds: Array<number>): Promise<Map<number, WorkVisitCount>> {
    if (workIds.length === 0) return new Map();
    const rows = await this.repository.queryWorkVisitCounts(workIds);
    const result = new Map<number, WorkVisitCount>(
      workIds.map((id) => [id, { viewCount: 0, chapterViewCount: 0 }]),
    );
    for (const row of rows) {
      result.set(row.id, {
        viewCount: row.viewCount,
        chapterViewCount: row.chapterViewCount,
      });
    }
    return result;
  }

  async rankWorkIdsByMetrics(params: {
    candidateIds: Array<number>;
    metric: 'viewCount' | 'chapterViewCount';
    order: SortOrder;
    skip: number;
    take: number;
  }): Promise<{
    ids: Array<number>;
    visits: Map<number, WorkVisitCount>;
  }> {
    const rows = await this.repository.rankWorkIdsByMetrics(params);
    const ids: Array<number> = [];
    const visits = new Map<number, WorkVisitCount>();
    for (const row of rows) {
      ids.push(row.id);
      visits.set(row.id, {
        viewCount: row.viewCount,
        chapterViewCount: row.chapterViewCount,
      });
    }
    return { ids, visits };
  }

  async chapterVisitCounts(chapterIds: Array<number>): Promise<Map<number, number>> {
    if (chapterIds.length === 0) return new Map();
    const rows = await this.repository.queryChapterVisitCounts(chapterIds);
    const result = new Map<number, number>();
    for (const row of rows) {
      result.set(row.chapterId, row.chapterViewCount);
    }
    return result;
  }

  async getPublicHotRankings(params: {
    period: PublicWorkRankingPeriod;
    contentType?: ContentType;
    limit: number;
    now?: Date;
  }): Promise<{
    updatedAt: Date;
    fallbackToAllTime: boolean;
    entries: Array<PublicHotRankingRow>;
  }> {
    const latestDay = await this.repository.findLatestArchivedDay();
    const updatedAt = latestDay
      ? new Date(latestDay.getTime() + DAY_MS)
      : siteDayStartOf(params.now ?? new Date());

    let entries = latestDay
      ? await this.repository.queryPublicHotRankings({
          latestDay,
          period: params.period,
          contentType: params.contentType,
          limit: params.limit,
        })
      : [];

    let fallbackToAllTime = false;
    if (entries.length === 0) {
      entries = await this.repository.queryPublicAllTimeHotRankings({
        contentType: params.contentType,
        limit: params.limit,
      });
      fallbackToAllTime = entries.length > 0;
    }

    return {
      updatedAt,
      fallbackToAllTime,
      entries,
    };
  }

  async getRankings(
    query: AdminAnalyticsRankingsQuery,
    now?: Date,
  ): Promise<AnalyticsHotRankingsOutput> {
    const { updatedAt, fallbackToAllTime, entries } = await this.getPublicHotRankings({
      period: query.period,
      contentType: query.contentType,
      limit: query.limit,
      now,
    });
    if (entries.length === 0) {
      return {
        period: query.period,
        updatedAt: updatedAt.toISOString(),
        fallbackToAllTime,
        items: [],
      };
    }

    const workIds = entries.map((entry) => entry.workId);
    const works = await this.db.orm.public.Work.where({ status: PublishStatus.Published })
      .with(notDeleted)
      .where((w) => w.id.in(workIds))
      .select(...ANALYTICS_WORK_FIELDS)
      .include('cover', (cover) => cover.select('key'))
      .all();
    const workMap = new Map(works.map((work) => [work.id, work]));

    const items: AnalyticsHotRankingsOutput['items'] = [];
    for (const entry of entries) {
      const work = workMap.get(entry.workId);
      if (!work) continue;
      items.push(this.mapper.toHotRankingItem(items.length + 1, entry.heatScore, work));
    }

    return {
      period: query.period,
      updatedAt: updatedAt.toISOString(),
      fallbackToAllTime,
      items,
    };
  }

  private async findWorkForAnalytics(id: number) {
    return this.db.orm.public.Work.where({ id })
      .with(notDeleted)
      .select(...ANALYTICS_WORK_FIELDS)
      .first();
  }
}
