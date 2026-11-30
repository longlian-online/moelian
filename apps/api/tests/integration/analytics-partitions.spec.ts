import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ContentType, DbClient, Prisma } from '@moelian/db';
import { listMigrationNames, readMigrationSql } from '@moelian/db/migrations';

import type { CosService } from '../../src/infra/cos/cos.service.ts';
import { AnalyticsQueryService } from '../../src/modules/analytics/analytics-query.service.ts';
import { AnalyticsMapper } from '../../src/modules/analytics/analytics.mapper.ts';
import { AnalyticsRepository } from '../../src/modules/analytics/analytics.repository.ts';
import { ResourceUrlService } from '../../src/modules/resources/resource-url.service.ts';

const toPgQuery = (sql: Prisma.Sql): { readonly text: string; readonly values: Array<unknown> } => {
  let text = sql.strings[0] ?? '';
  for (let i = 0; i < sql.values.length; i += 1) {
    text += `$${i + 1}${sql.strings[i + 1] ?? ''}`;
  }
  return { text, values: [...sql.values] };
};

const createPgliteDbAdapter = (pg: PGlite): DbClient =>
  ({
    $queryRaw: async <T>(sql: Prisma.Sql): Promise<T> => {
      const { text, values } = toPgQuery(sql);
      const result = await pg.query(text, values);
      return result.rows as T;
    },
    work: {
      count: async (args?: { where?: { content_type?: ContentType } }) => {
        const contentType = args?.where?.content_type;
        const result = contentType
          ? await pg.query<{ count: number }>(
              'SELECT count(*)::integer AS count FROM "Work" WHERE deleted_at IS NULL AND content_type = $1::"ContentType"',
              [contentType],
            )
          : await pg.query<{ count: number }>(
              'SELECT count(*)::integer AS count FROM "Work" WHERE deleted_at IS NULL',
            );
        return result.rows[0]?.count ?? 0;
      },
      findFirst: async (args?: { where?: { id?: number; content_type?: ContentType } }) => {
        const id = args?.where?.id;
        const contentType = args?.where?.content_type;
        const result = contentType
          ? await pg.query<{ id: number; title: string; content_type: ContentType }>(
              'SELECT id, title, content_type FROM "Work" WHERE id = $1 AND deleted_at IS NULL AND content_type = $2::"ContentType" LIMIT 1',
              [id, contentType],
            )
          : await pg.query<{ id: number; title: string; content_type: ContentType }>(
              'SELECT id, title, content_type FROM "Work" WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
              [id],
            );
        return result.rows[0] ?? null;
      },
    },
    chapter: {
      count: async (args?: { where?: { work_id?: number } }) => {
        const result = await pg.query<{ count: number }>(
          'SELECT count(*)::integer AS count FROM "Chapter" WHERE work_id = $1 AND deleted_at IS NULL',
          [args?.where?.work_id],
        );
        return result.rows[0]?.count ?? 0;
      },
    },
  }) as unknown as DbClient;

describe('PGlite 分区表集成测试：AnalyticsEvent 跨月写入与原生 SQL 聚合', () => {
  let pg: PGlite;
  let queryService: AnalyticsQueryService;

  beforeAll(async () => {
    pg = new PGlite();
    const names = await listMigrationNames();
    for (const name of names) {
      await pg.exec(await readMigrationSql(name));
    }

    const db = createPgliteDbAdapter(pg);
    const cos = {
      getPublicReadUrl: vi.fn<(key: string) => string>((key) => `https://cdn.example.com/${key}`),
    } as unknown as CosService;
    const repository = new AnalyticsRepository(db);
    const mapper = new AnalyticsMapper(new ResourceUrlService(cos));
    queryService = new AnalyticsQueryService(repository, mapper);

    await pg.exec(`
      INSERT INTO "Resource" (id, type, key, name, ext, size, status, updated_at)
      VALUES (1, 'Cover', 'Cover/w1.webp', 'w1', 'webp', 1024, 'Enable', NOW());

      INSERT INTO "Work" (id, biz_no, title, content_type, author, description, status, serial_status, length_type, cover_id)
      VALUES
        (1, 'biz-w1', '星月漫画', 'Manga', '作者甲', '简介一', 'Enable', 'Serializing', 'Short', 1),
        (2, 'biz-w2', '白昼小说', 'Novel', '作者乙', '简介二', 'Enable', 'Completed', 'Long', NULL);

      INSERT INTO "Chapter" (id, biz_no, work_id, no, priority, title, content_type, status)
      VALUES
        (10, 'biz-c10', 1, 1, 1, '第一话', 'Manga', 'Enable'),
        (11, 'biz-c11', 1, 2, 2, '第二话', 'Manga', 'Enable'),
        (20, 'biz-c20', 2, 1, 1, '第一章', 'Novel', 'Enable');

      -- 2026-11-30 23:30 北京时间 (UTC 15:30) 落入 AnalyticsEvent_202611
      -- 2026-12-01 00:30 北京时间 (UTC 16:30) 落入 AnalyticsEvent_202612
      INSERT INTO "AnalyticsEvent" (event_id, event_type, work_id, chapter_id, reading_attempt_id, reading_session_id, received_at, properties)
      VALUES
        ('00000000-0000-4000-8000-000000000001', 'work_detail_view', 1, NULL, NULL, NULL, '2026-11-30T15:30:00.000Z', '{}'),
        ('00000000-0000-4000-8000-000000000002', 'chapter_view', 1, 10, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', '2026-11-30T15:35:00.000Z', '{}'),
        ('00000000-0000-4000-8000-000000000003', 'chapter_complete', 1, 10, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', '2026-11-30T15:40:00.000Z', '{}'),
        ('00000000-0000-4000-8000-000000000004', 'chapter_view', 1, 11, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', '2026-11-30T16:30:00.000Z', '{}'),
        ('00000000-0000-4000-8000-000000000005', 'moelian.work_share_click', NULL, NULL, NULL, NULL, '2026-11-30T16:40:00.000Z', '{"workId": 1}'),
        ('00000000-0000-4000-8000-000000000006', 'moelian.novel_quote_share_click', NULL, NULL, NULL, NULL, '2026-11-30T16:45:00.000Z', '{"workId": 2, "chapterId": 20}'),
        ('00000000-0000-4000-8000-000000000007', 'moelian.site_stay', NULL, NULL, NULL, NULL, '2026-11-30T15:45:00.000Z', '{"siteVisitId": "cccccccc-cccc-4ccc-8ccc-ccccccccccc1", "durationMs": 12000}'),
        ('00000000-0000-4000-8000-000000000008', 'moelian.site_stay', NULL, NULL, NULL, NULL, '2026-11-30T16:50:00.000Z', '{"siteVisitId": "cccccccc-cccc-4ccc-8ccc-ccccccccccc2", "durationMs": 28000}');
    `);
  }, 30_000);

  afterAll(async () => {
    await pg.close();
  });

  it('跨月分区表按北京时间正确切分总览、完读率、平均停留时长及作品/章节排行', async () => {
    const partitions = await pg.query<{ partition_name: string; cnt: number }>(`
      SELECT tableoid::regclass::text AS partition_name, count(*)::integer AS cnt
      FROM "AnalyticsEvent"
      GROUP BY 1
      ORDER BY 1
    `);
    expect(partitions.rows).toEqual([
      { partition_name: '"AnalyticsEvent_202611"', cnt: 4 },
      { partition_name: '"AnalyticsEvent_202612"', cnt: 4 },
    ]);

    const overview = await queryService.getOverview({
      start: '2026-11-30',
      end: '2026-12-01',
    });
    expect(overview.overview).toEqual({
      detailViews: 1,
      chapterViews: 2,
      completions: 1,
      attempts: 2,
      completedAttempts: 1,
      completionRate: 0.5,
      shareClicks: 1,
      quoteClicks: 1,
      averageStayMs: 20_000,
    });
    expect(overview.trend).toHaveLength(2);
    expect(overview.trend[0]).toMatchObject({
      date: '2026-11-30',
      detailViews: 1,
      chapterViews: 1,
      completions: 1,
      completionRate: 1,
      averageStayMs: 12_000,
    });
    expect(overview.trend[1]).toMatchObject({
      date: '2026-12-01',
      chapterViews: 1,
      shareClicks: 1,
      quoteClicks: 1,
      completionRate: 0,
      averageStayMs: 28_000,
    });

    const worksRank = await queryService.getWorks({
      start: '2026-11-30',
      end: '2026-12-01',
      sort: 'chapterViews',
      order: 'desc',
    });
    expect(worksRank.total).toBe(2);
    expect(worksRank.items[0]).toMatchObject({
      id: 1,
      title: '星月漫画',
      contentType: 'Manga',
      coverUrl: 'https://cdn.example.com/Cover/w1.webp',
      chapterViews: 2,
      completionRate: 0.5,
      shareClicks: 1,
    });
    expect(worksRank.items[1]).toMatchObject({
      id: 2,
      title: '白昼小说',
      contentType: 'Novel',
      coverUrl: null,
      quoteClicks: 1,
    });

    const workChapters = await queryService.getWorkChapters(
      { start: '2026-11-30', end: '2026-12-01', sort: 'completionRate', order: 'desc' },
      1,
    );
    expect(workChapters.total).toBe(2);
    expect(workChapters.items[0]).toMatchObject({
      id: 10,
      title: '第一话',
      chapterViews: 1,
      completions: 1,
      completionRate: 1,
    });
    expect(workChapters.items[1]).toMatchObject({
      id: 11,
      title: '第二话',
      chapterViews: 1,
      completions: 0,
      completionRate: 0,
    });
  });
});
