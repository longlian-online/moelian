import { HOUR_MS } from '#shared/beijingDate';

/** 按整点小时重算并覆盖单小时作品阅读指标（同一事务内幂等替换）。 */
export const refreshWorkHourlyMetrics = async (statHour: Date) => {
  const end = new Date(statHour.getTime() + HOUR_MS);
  await useDB().$transaction(async (tx) => {
    await tx.$executeRaw`
      DELETE FROM "WorkHourlyMetric"
      WHERE "stat_hour" = ${statHour}
    `;
    await tx.$executeRaw`
      INSERT INTO "WorkHourlyMetric" (
        "stat_hour", "work_id", "detail_views", "chapter_views", "chapter_completions", "updated_at"
      )
      SELECT
        ${statHour},
        "work_id",
        COUNT(*) FILTER (WHERE "event_type" = 'work_detail_view'),
        COUNT(*) FILTER (WHERE "event_type" = 'chapter_view'),
        COUNT(*) FILTER (WHERE "event_type" = 'chapter_complete'),
        NOW()
      FROM "AnalyticsEvent"
      WHERE "received_at" >= ${statHour}
        AND "received_at" < ${end}
        AND "event_type" IN ('work_detail_view', 'chapter_view', 'chapter_complete')
        AND "work_id" IS NOT NULL
      GROUP BY "work_id"
    `;
  });
};
