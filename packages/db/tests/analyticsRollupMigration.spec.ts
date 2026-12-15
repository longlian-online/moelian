import { describe, expect, it } from 'vitest';

import { listMigrationNames, readMigrationSql } from '../src/migrations';
import { withPglite } from './migration-test-helpers';

const ANALYTICS_ROLLUP_MIGRATION = '20261215103000_add_analytics_rollup_tables';

describe('packages/db analytics multi-granularity rollup migration', () => {
  it('存量历史埋点在执行聚合迁移时自动回填周/日/小时三层快照，且保留当前未结束整点小时为实时尾部', async () => {
    const names = await listMigrationNames();
    const rollupIndex = names.indexOf(ANALYTICS_ROLLUP_MIGRATION);
    expect(rollupIndex).toBe(names.length - 1);

    await withPglite(async (db) => {
      for (const name of names.slice(0, rollupIndex)) {
        await db.exec(await readMigrationSql(name));
      }

      // 2026-11-30（周一）至 2026-12-06（周日）构成完整北京自然周；
      // 同时写入当前未完成整点小时事件，验证不会被提前冻结进已完成小时桶。
      await db.exec(`
        INSERT INTO "AnalyticsEvent" (
          "event_id",
          "event_type",
          "work_id",
          "chapter_id",
          "reading_attempt_id",
          "reading_session_id",
          "received_at",
          "properties"
        )
        VALUES
          ('00000000-0000-4000-8000-000000000101', 'work_detail_view', 1, NULL, NULL, NULL, '2026-11-30T02:10:00.000Z', '{}'),
          ('00000000-0000-4000-8000-000000000102', 'chapter_view', 1, 10, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', '2026-11-30T02:50:00.000Z', '{}'),
          ('00000000-0000-4000-8000-000000000103', 'chapter_complete', 1, 10, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', '2026-11-30T03:05:00.000Z', '{}'),
          ('00000000-0000-4000-8000-000000000104', 'moelian.work_share_click', NULL, NULL, NULL, NULL, '2026-12-02T04:00:00.000Z', '{"workId": 1}'),
          ('00000000-0000-4000-8000-000000000105', 'moelian.site_stay', NULL, NULL, NULL, NULL, '2026-11-30T02:15:00.000Z', '{"siteVisitId": "cccccccc-cccc-4ccc-8ccc-ccccccccccc1", "durationMs": 10000}'),
          ('00000000-0000-4000-8000-000000000106', 'moelian.site_stay', NULL, NULL, NULL, NULL, '2026-11-30T03:15:00.000Z', '{"siteVisitId": "cccccccc-cccc-4ccc-8ccc-ccccccccccc1", "durationMs": 20000}'),
          ('00000000-0000-4000-8000-000000000107', 'moelian.search_submit', NULL, NULL, NULL, NULL, '2026-11-30T02:20:00.000Z', '{"keyword": "Yuri"}'),
          ('00000000-0000-4000-8000-000000000108', 'moelian.search_submit', NULL, NULL, NULL, NULL, '2026-12-03T05:20:00.000Z', '{"keyword": "  yuri  "}'),
          ('00000000-0000-4000-8000-000000000109', 'work_detail_view', 1, NULL, NULL, NULL, date_trunc('hour', CURRENT_TIMESTAMP) + INTERVAL '10 seconds', '{}');
      `);

      await db.exec(await readMigrationSql(ANALYTICS_ROLLUP_MIGRATION));

      const currentHourBucket = await db.query<{ cnt: number }>(
        `SELECT COUNT(*)::integer AS cnt
         FROM "AnalyticsRollupBucket"
         WHERE "granularity" = 'Hour'
           AND "bucket_start" >= date_trunc('hour', CURRENT_TIMESTAMP)`,
      );
      expect(currentHourBucket.rows[0]?.cnt).toBe(0);

      const weekMetric = await db.query<{
        detail_views: string;
        chapter_views: string;
        chapter_completions: string;
        reading_attempts: string;
        completed_attempts: string;
        share_clicks: string;
      }>(
        `SELECT
           SUM("detail_views")::text AS detail_views,
           SUM("chapter_views")::text AS chapter_views,
           SUM("chapter_completions")::text AS chapter_completions,
           SUM("reading_attempts")::text AS reading_attempts,
           SUM("completed_attempts")::text AS completed_attempts,
           SUM("share_clicks")::text AS share_clicks
         FROM "AnalyticsWorkMetric"
         WHERE "granularity" = 'Week'
           AND "bucket_start" = '2026-11-29T16:00:00.000Z'
           AND "work_id" = 1`,
      );
      expect(weekMetric.rows[0]).toEqual({
        detail_views: '1',
        chapter_views: '1',
        chapter_completions: '1',
        reading_attempts: '1',
        completed_attempts: '1',
        share_clicks: '1',
      });

      const dayStay = await db.query<{ visit_cnt: number; duration_ms: string }>(
        `SELECT
           COUNT(*)::integer AS visit_cnt,
           SUM("duration_ms")::text AS duration_ms
         FROM "AnalyticsStayMetric"
         WHERE "granularity" = 'Day'
           AND "bucket_start" = '2026-11-29T16:00:00.000Z'`,
      );
      expect(dayStay.rows[0]).toEqual({
        visit_cnt: 1,
        duration_ms: '30000',
      });

      const weekKeyword = await db.query<{ display_keyword: string; search_count: string }>(
        `SELECT "display_keyword", "search_count"::text AS search_count
         FROM "AnalyticsKeywordMetric"
         WHERE "granularity" = 'Week'
           AND "bucket_start" = '2026-11-29T16:00:00.000Z'
           AND "norm_keyword" = 'yuri'`,
      );
      expect(weekKeyword.rows[0]).toEqual({
        display_keyword: 'Yuri',
        search_count: '2',
      });
    });
  }, 30_000);
});
