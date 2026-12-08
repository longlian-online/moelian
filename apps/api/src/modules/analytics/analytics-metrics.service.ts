import { Inject, Injectable } from '@nestjs/common';

import { DB_CLIENT } from '#infra/db/db.tokens.ts';
import {
  WORK_ANALYTICS_EVENT_TYPE_LIST,
  WORK_ANALYTICS_EVENT_TYPES,
} from '@moelian/contracts/public';
import type { DbClient, WorkHourlyMetric } from '@moelian/db';
import { Prisma } from '@moelian/db';

const HOUR_MS = 60 * 60 * 1000;

export interface WorkHourlyMetricRefreshResult {
  readonly statHour: Date;
  readonly workCount: number;
}

type HourlyMetricAggregateRow = Readonly<
  Pick<WorkHourlyMetric, 'work_id' | 'detail_views' | 'chapter_views' | 'chapter_completions'>
>;

const resolveTargetStatHour = (targetHour?: Date): Date => {
  if (targetHour) {
    return new Date(Math.floor(targetHour.getTime() / HOUR_MS) * HOUR_MS);
  }
  const currentHourMs = Math.floor(Date.now() / HOUR_MS) * HOUR_MS;
  return new Date(currentHourMs - HOUR_MS);
};

@Injectable()
export class AnalyticsMetricsService {
  constructor(@Inject(DB_CLIENT) private readonly db: DbClient) {}

  /** 单事务 DELETE + INSERT 幂等覆盖目标整点小时 [statHour, statHour + 1h) 的作品热度汇总。 */
  async refreshHourlyMetrics(targetHour?: Date): Promise<WorkHourlyMetricRefreshResult> {
    const statHour = resolveTargetStatHour(targetHour);
    const hourEnd = new Date(statHour.getTime() + HOUR_MS);
    const now = new Date();

    const workCount = await this.db.$transaction(async (tx) => {
      await tx.workHourlyMetric.deleteMany({
        where: { stat_hour: statHour },
      });

      const rows = await tx.$queryRaw<Array<HourlyMetricAggregateRow>>(Prisma.sql`
        SELECT
          work_id::integer AS work_id,
          count(*) FILTER (WHERE event_type = ${WORK_ANALYTICS_EVENT_TYPES.detail})::bigint AS detail_views,
          count(*) FILTER (WHERE event_type = ${WORK_ANALYTICS_EVENT_TYPES.chapter})::bigint AS chapter_views,
          count(*) FILTER (WHERE event_type = ${WORK_ANALYTICS_EVENT_TYPES.chapter_complete})::bigint AS chapter_completions
        FROM "AnalyticsEvent"
        WHERE received_at >= ${statHour}
          AND received_at < ${hourEnd}
          AND work_id IS NOT NULL
          AND event_type = ANY(${[...WORK_ANALYTICS_EVENT_TYPE_LIST]}::text[])
        GROUP BY work_id
      `);

      if (rows.length > 0) {
        await tx.workHourlyMetric.createMany({
          data: rows.map((row) => ({
            stat_hour: statHour,
            work_id: row.work_id,
            detail_views: row.detail_views,
            chapter_views: row.chapter_views,
            chapter_completions: row.chapter_completions,
            updated_at: now,
          })),
        });
      }

      return rows.length;
    });

    return { statHour, workCount };
  }
}
