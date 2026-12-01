import { beijingDayStart, DAY_MS } from '#shared/beijingDate';

/** 按北京时间自然日重算并覆盖单日作品阅读指标（同一事务内幂等替换）。 */
export const refreshWorkDailyMetrics = async (statDate: string) => {
  const start = beijingDayStart(statDate);
  const end = new Date(start.getTime() + DAY_MS);
  await useDB().$transaction(async (tx) => {
    await tx.$executeRaw`
      DELETE FROM "WorkDailyMetric"
      WHERE "stat_date" = ${statDate}::date
    `;
    await tx.$executeRaw`
      INSERT INTO "WorkDailyMetric" (
        "stat_date", "work_id", "detail_views", "chapter_views", "chapter_completions", "updated_at"
      )
      SELECT
        ${statDate}::date,
        "work_id",
        COUNT(*) FILTER (WHERE "event_type" = 'work_detail_view'),
        COUNT(*) FILTER (WHERE "event_type" = 'chapter_view'),
        COUNT(*) FILTER (WHERE "event_type" = 'chapter_complete'),
        NOW()
      FROM "AnalyticsEvent"
      WHERE "received_at" >= ${start}
        AND "received_at" < ${end}
        AND "event_type" IN ('work_detail_view', 'chapter_view', 'chapter_complete')
        AND "work_id" IS NOT NULL
      GROUP BY "work_id"
    `;
  });
};
