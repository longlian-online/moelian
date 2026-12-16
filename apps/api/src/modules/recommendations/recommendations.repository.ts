import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type { ContentType, RecommendationHotConfig } from '@moelian/contracts/common';
import { DAY_MS, formatSiteDate, SITE_TIME_ZONE, siteDayStart } from '@moelian/contracts/common';
import type { DbClient } from '@moelian/db';
import { Prisma, PublishStatus } from '@moelian/db';

/** 热度聚合查询输出行（供定时写入分类型热榜与后台试算预览复用）。 */
export interface HotWorkScoreRow {
  workId: number;
  contentType: ContentType;
  score: number;
}

interface RawHotWorkScoreRow {
  work_id: number;
  content_type: ContentType;
  score: number;
}

/** 推荐数据访问仓库：承载最新路双指针索引范围查询与热度窗口衰减聚合 SQL。 */
@Injectable()
export class RecommendationsRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  /** 按作品 ID 倒序范围查询上架作品 ID（用于首次初始化、tail 右移与触底回卷扫描）。 */
  async listPublishedIdsDesc(options: {
    contentType?: ContentType;
    ltId?: number;
    lteId?: number;
    limit: number;
  }): Promise<Array<number>> {
    const idFilter: Prisma.IntFilter<'Work'> = {};
    if (options.ltId !== undefined) idFilter.lt = options.ltId;
    if (options.lteId !== undefined) idFilter.lte = options.lteId;

    const rows = await this.db.work.findMany({
      where: {
        status: PublishStatus.Published,
        deleted_at: null,
        content_type: options.contentType,
        id: options.ltId !== undefined || options.lteId !== undefined ? idFilter : undefined,
      },
      select: { id: true },
      orderBy: { id: 'desc' },
      take: options.limit,
    });
    return rows.map((row) => row.id);
  }

  /** 按作品 ID 升序查询 head 之后的新上架作品 ID，紧贴队头逐批消费以防漏书。 */
  async listPublishedIdsAscAfter(options: {
    contentType?: ContentType;
    gtId: number;
    limit: number;
  }): Promise<Array<number>> {
    const rows = await this.db.work.findMany({
      where: {
        status: PublishStatus.Published,
        deleted_at: null,
        content_type: options.contentType,
        id: { gt: options.gtId },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: options.limit,
    });
    return rows.map((row) => row.id);
  }

  /** 按阈值上限截断统计新增积压数，避免全表 COUNT。 */
  async countNewPublishedWorksCapped(options: {
    contentType?: ContentType;
    gtId: number;
    cap: number;
  }): Promise<number> {
    const rows = await this.db.work.findMany({
      where: {
        status: PublishStatus.Published,
        deleted_at: null,
        content_type: options.contentType,
        id: { gt: options.gtId },
      },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: options.cap,
    });
    return rows.length;
  }

  /** 按站点自然日汇总窗口期内 WorkHourlyMetric 并叠加指数半衰期计算作品热度分。 */
  async computeDecayedHotScores(options: {
    hotConfig: RecommendationHotConfig;
    runAt: Date;
    contentType?: ContentType;
  }): Promise<Array<HotWorkScoreRow>> {
    const { hotConfig, runAt, contentType } = options;
    // 以站点时区自然日为粒度计算衰减偏移 d，使同一天的各小时汇总共享相同衰减系数。
    const todayStart = siteDayStart(formatSiteDate(runAt));
    const windowStart = new Date(todayStart.getTime() - (hotConfig.windowDays - 1) * DAY_MS);

    const contentTypeClause = contentType
      ? Prisma.sql`AND w.content_type = ${contentType}::"ContentType"`
      : Prisma.empty;

    const rows = await this.db.$queryRaw<Array<RawHotWorkScoreRow>>(Prisma.sql`
      WITH daily_metrics AS (
        SELECT
          m.work_id,
          GREATEST(
            0,
            (
              (${runAt}::timestamptz AT TIME ZONE ${SITE_TIME_ZONE})::date
              - (m.stat_hour AT TIME ZONE ${SITE_TIME_ZONE})::date
            )
          )::double precision AS day_offset,
          SUM(m.detail_views)::double precision AS detail_views,
          SUM(m.chapter_views)::double precision AS chapter_views,
          SUM(m.chapter_completions)::double precision AS chapter_completions
        FROM "WorkHourlyMetric" m
        WHERE m.stat_hour >= ${windowStart}
          AND m.stat_hour < ${runAt}
        GROUP BY m.work_id, day_offset
      )
      SELECT
        w.id::integer AS work_id,
        w.content_type AS content_type,
        SUM(
          (
            dm.detail_views * ${hotConfig.weights.detailView}::double precision
            + dm.chapter_views * ${hotConfig.weights.chapterView}::double precision
            + dm.chapter_completions * ${hotConfig.weights.chapterCompletion}::double precision
          ) * POWER(0.5::double precision, dm.day_offset / ${hotConfig.halfLifeDays}::double precision)
        )::double precision AS score
      FROM daily_metrics dm
      INNER JOIN "Work" w ON w.id = dm.work_id
      WHERE w.status = 'Published'
        AND w.deleted_at IS NULL
        ${contentTypeClause}
      GROUP BY w.id, w.content_type
      HAVING SUM(
        (
          dm.detail_views * ${hotConfig.weights.detailView}::double precision
          + dm.chapter_views * ${hotConfig.weights.chapterView}::double precision
          + dm.chapter_completions * ${hotConfig.weights.chapterCompletion}::double precision
        ) * POWER(0.5::double precision, dm.day_offset / ${hotConfig.halfLifeDays}::double precision)
      ) > 0
      ORDER BY score DESC, w.id DESC
    `);

    return rows.map((row) => ({
      workId: row.work_id,
      contentType: row.content_type,
      score: row.score,
    }));
  }
}
