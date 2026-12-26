import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import type { ContentType, RecommendationHotConfig } from '@moelian/contracts/common';
import { DAY_MS } from '@moelian/contracts/common';
import type { DbClient } from '@moelian/db';
import { Prisma } from '@moelian/db';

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

/** 推荐数据访问仓库：承载基于 WorkHourlyMetric 的多日滚动窗口与指数半衰期热度聚合 CTE。 */
@Injectable()
export class RecommendationsRepository {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  /** 按距 runAt 的滚动 24 小时天桶（d = 0..windowDays-1）汇总 WorkHourlyMetric 并叠加指数半衰期计算作品热度分。 */
  async computeDecayedHotScores(options: {
    hotConfig: RecommendationHotConfig;
    runAt: Date;
    contentType?: ContentType;
  }): Promise<Array<HotWorkScoreRow>> {
    const { hotConfig, runAt, contentType } = options;
    // 采用滚动 windowDays * 24h 窗口与 24h 整天桶衰减偏移，避免每日 00:10 自然日切换瞬间出现空窗断崖。
    const windowStart = new Date(runAt.getTime() - hotConfig.windowDays * DAY_MS);

    const contentTypeClause = contentType
      ? Prisma.sql`AND w.content_type = ${contentType}::"ContentType"`
      : Prisma.empty;

    const rows = await this.db.$queryRaw<Array<RawHotWorkScoreRow>>(Prisma.sql`
      WITH daily_metrics AS (
        SELECT
          m.work_id,
          GREATEST(
            0,
            FLOOR(EXTRACT(EPOCH FROM (${runAt}::timestamptz - m.stat_hour)) / 86400.0)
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
