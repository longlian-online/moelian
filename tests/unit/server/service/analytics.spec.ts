import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import {
  analyticsBounds,
  analyticsRows,
  cumulativeChapterVisits,
  cumulativeWorkVisits,
} from '#server/repository/analytics';
import {
  getAnalyticsDashboard,
  getAnalyticsWork,
  getAnalyticsWorkChapters,
  getAnalyticsWorks,
} from '#server/service/analytics';
import { DATA_NOT_EXISTS } from '#server/types/business_exception';
import {
  AnalyticsChaptersQuery,
  AnalyticsQuery,
  AnalyticsWorksQuery,
} from '#shared/dto/admin/analytics';
import type { Prisma } from '~~/generated/prisma/client';

import {
  analyticsIndexesMigration,
  analyticsMigration,
  analyticsPartitionsMigration,
  analyticsTableMigration,
} from '../analyticsMigrations';

const db = new PGlite();
const query = { start: '2026-11-10', end: '2026-11-11' };
let eventId = 0;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const event = async (
  type: string,
  at: string,
  work = 1,
  chapter: number | null = 11,
  attempt: number | null = null,
  properties = {},
  session = 100,
) => {
  await db.query(
    `INSERT INTO "AnalyticsEvent" (event_id,event_type,work_id,chapter_id,reading_attempt_id,reading_session_id,received_at,properties) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      uuid(++eventId),
      type,
      work || null,
      chapter,
      attempt === null ? null : uuid(attempt),
      attempt === null ? null : uuid(session),
      at,
      JSON.stringify(properties),
    ],
  );
};
beforeAll(async () => {
  await db.exec(`CREATE TYPE "ContentType" AS ENUM ('Manga','Novel');
 CREATE TABLE "Resource" (id integer PRIMARY KEY, key text);
 CREATE TABLE "Work" (id integer PRIMARY KEY, title text, content_type "ContentType", deleted_at timestamptz, cover_id integer);
 CREATE TABLE "Chapter" (id integer PRIMARY KEY, work_id integer, title text, no integer, priority integer DEFAULT 0, deleted_at timestamptz);
 INSERT INTO "Work" VALUES (1,'漫画一','Manga',null,null),(2,'小说二','Novel',null,null),(3,'已删除','Manga',now(),null);
 INSERT INTO "Chapter" (id,work_id,title,no) VALUES (11,1,'第一章',1),(12,1,'第二章',2),(21,2,'小说第一章',1);`);
  for (const name of [
    analyticsTableMigration,
    analyticsIndexesMigration,
    analyticsPartitionsMigration,
  ]) {
    await db.exec(await analyticsMigration(name));
  }
}, 30000);
afterAll(() => db.close());
beforeEach(async () => {
  await db.exec('TRUNCATE "AnalyticsEvent"');
  vi.stubGlobal('useDB', () => ({
    $queryRaw: async (sql: Prisma.Sql) => (await db.query(sql.text, sql.values)).rows,
    work: {
      findFirst: async ({ where }: { where: { id: number; content_type?: string } }) =>
        (
          await db.query(
            `SELECT id,title,content_type FROM "Work" WHERE deleted_at IS NULL AND id=$1 AND ($2::text IS NULL OR content_type::text=$2)`,
            [where.id, where.content_type ?? null],
          )
        ).rows[0] ?? null,
      count: async ({ where }: { where: { content_type?: string } }) =>
        (
          await db.query<{ count: number }>(
            `SELECT count(*)::integer AS count FROM "Work" WHERE deleted_at IS NULL AND ($1::text IS NULL OR content_type::text=$1)`,
            [where.content_type ?? null],
          )
        ).rows[0]?.count ?? 0,
    },
    chapter: {
      count: async ({ where }: { where: { work_id: number } }) =>
        (
          await db.query<{ count: number }>(
            'SELECT count(*)::integer AS count FROM "Chapter" WHERE work_id=$1 AND deleted_at IS NULL',
            [where.work_id],
          )
        ).rows[0]?.count ?? 0,
    },
    analyticsEvent: {
      groupBy: async ({
        by,
        where,
      }: {
        by: Array<string>;
        where: { work_id?: { in: Array<number> }; chapter_id?: { in: Array<number> } };
      }) => {
        if (by.includes('event_type'))
          return (
            await db.query<{
              work_id: number;
              event_type: string;
              count: number;
            }>(
              "SELECT work_id,event_type,count(*)::integer AS count FROM \"AnalyticsEvent\" WHERE work_id=ANY($1) AND event_type IN ('chapter_view','work_detail_view') GROUP BY work_id,event_type",
              [where.work_id?.in ?? []],
            )
          ).rows.map((row) => ({
            work_id: row.work_id,
            event_type: row.event_type,
            count: row.count,
            _count: { _all: row.count },
          }));
        return (
          await db.query<{ chapter_id: number; count: number }>(
            'SELECT chapter_id,count(*)::integer AS count FROM "AnalyticsEvent" WHERE chapter_id=ANY($1) AND event_type=\'chapter_view\' GROUP BY chapter_id',
            [where.chapter_id?.in ?? []],
          )
        ).rows.map((row) => ({
          chapter_id: row.chapter_id,
          count: row.count,
          _count: { _all: row.count },
        }));
      },
    },
  }));
});

test('北京时间两端边界、补零、类型筛选以及历史无 ID 阅读', async () => {
  await event('work_detail_view', '2026-11-09T15:59:59.999Z');
  await event('work_detail_view', '2026-11-09T16:00:00Z');
  await event('chapter_view', '2026-11-10T01:00:00Z');
  await event('chapter_view', '2026-11-10T02:00:00Z', 2, 21);
  await event('chapter_view', '2026-11-11T15:59:59.999Z', 2, 21);
  await event('chapter_view', '2026-11-11T16:00:00Z', 2, 21);
  await event('work_detail_view', '2026-11-10T00:00:00Z', 3);
  const manga = await getAnalyticsDashboard({ ...query, type: 'Manga' });
  expect(manga.overview).toMatchObject({
    detailViews: 1,
    chapterViews: 1,
    attempts: 0,
    completionRate: null,
  });
  const mangaWorks = await getAnalyticsWorks({ ...query, type: 'Manga' });
  expect(mangaWorks.items.map((work) => work.id)).toEqual([1]);
  expect(manga.trend.map((day) => [day.date, day.chapterViews])).toEqual([
    ['2026-11-10', 1],
    ['2026-11-11', 0],
  ]);
  const novel = await getAnalyticsDashboard({ ...query, type: 'Novel' });
  expect(novel.overview.chapterViews).toBe(2);
  const novelWorks = await getAnalyticsWorks({ ...query, type: 'Novel' });
  expect(novelWorks.items.map((work) => work.id)).toEqual([2]);
  const chapters = await getAnalyticsWorkChapters(query, 1);
  expect(chapters.items.map((chapter) => chapter.chapterViews)).toEqual([1, 0]);
  await expect(getAnalyticsWork({ ...query, type: 'Novel' }, 1)).rejects.toThrow(DATA_NOT_EXISTS);
  await expect(getAnalyticsWorkChapters({ ...query, type: 'Novel' }, 1)).rejects.toThrow(
    DATA_NOT_EXISTS,
  );
});

test('读完以尝试、会话、作品、章节及时间配对，跨范围读完有效且重复完成不提高比率', async () => {
  await event('chapter_view', '2026-11-10T00:00:00Z', 1, 11, 1);
  await event('chapter_complete', '2026-11-12T00:00:00Z', 1, 11, 1);
  await event('chapter_complete', '2026-11-12T00:01:00Z', 1, 11, 1);
  await event('chapter_view', '2026-11-10T00:00:00Z', 1, 11, 2);
  await event('chapter_complete', '2026-11-10T01:00:00Z', 1, 12, 2);
  await event('chapter_complete', '2026-11-10T01:00:00Z', 2, 21, 2);
  await event('chapter_complete', '2026-11-10T01:00:00Z', 1, 11, 2, {}, 101);
  await event('chapter_complete', '2026-11-09T23:00:00Z', 1, 11, 2);
  // 范围外开始的尝试，其范围内读完只计读完次数。
  await event('chapter_view', '2026-11-08T00:00:00Z', 1, 11, 3);
  await event('chapter_complete', '2026-11-10T01:00:00Z', 1, 11, 3);
  const result = await getAnalyticsDashboard({ ...query, type: 'Manga' });
  expect(result.overview).toMatchObject({
    chapterViews: 2,
    attempts: 2,
    completedAttempts: 1,
    completionRate: 0.5,
    completions: 4,
  });
  expect(result.trend[0]?.completionRate).toBe(0.5);
});

test('分享读取历史 properties，小说安利独立统计，非法扩展 ID 不影响查询', async () => {
  await event('moelian.work_share_click', '2026-11-10T00:00:00Z', 0, null, null, { workId: 1 });
  await event('moelian.work_share_click', '2026-11-10T00:00:00Z', 0, null, null, {
    workId: 2,
    chapterId: 21,
  });
  await event('moelian.novel_quote_share_click', '2026-11-10T00:00:00Z', 0, null, null, {
    workId: 2,
    chapterId: 21,
  });
  await event('moelian.work_share_click', '2026-11-10T00:00:00Z', 0, null, null, {
    workId: 'invalid',
  });
  await event('moelian.work_share_click', '2026-11-10T00:00:00Z', 0, null, null, {
    workId: 9999999999,
    chapterId: 9999999999,
  });
  const result = await getAnalyticsDashboard(query);
  expect(result.overview).toMatchObject({ shareClicks: 2, quoteClicks: 1 });
  expect((await getAnalyticsWork(query, 2)).work.quoteClicks).toBe(1);
});

test('时长先跨日按访问汇总，再平均；类型筛选保持明确的全站口径', async () => {
  await event('moelian.site_stay', '2026-11-10T00:00:00Z', 0, null, null, {
    siteVisitId: uuid(10),
    durationMs: 1000,
  });
  await event('moelian.site_stay', '2026-11-11T00:00:00Z', 0, null, null, {
    siteVisitId: uuid(10),
    durationMs: 3000,
  });
  await event('moelian.site_stay', '2026-11-11T00:00:00Z', 0, null, null, {
    siteVisitId: uuid(11),
    durationMs: 2000,
  });
  const result = await getAnalyticsDashboard({ ...query, type: 'Novel' });
  expect(result.overview.averageStayMs).toBe(3000);
  expect(result.trend.map((day) => day.averageStayMs)).toEqual([1000, 2500]);
});

test('空结果保留日期与章节，读完率和平均时长无分母为 null', async () => {
  const result = await getAnalyticsDashboard(query);
  expect(result.overview).toMatchObject({
    detailViews: 0,
    chapterViews: 0,
    completionRate: null,
    averageStayMs: null,
  });
  expect(result.trend).toHaveLength(2);
  expect(result.trend.every((day) => day.chapterViews === 0)).toBe(true);
  const chapters = await getAnalyticsWorkChapters(query, 1);
  expect(chapters.items).toHaveLength(2);
  expect(chapters.items.every((chapter) => chapter.completionRate === null)).toBe(true);
});

test('累计访问与看板事件口径一致，无访问的作品和章节返回零值', async () => {
  await event('work_detail_view', '2020-01-01T00:00:00Z');
  await event('chapter_view', '2020-01-01T00:00:00Z');
  await event('chapter_view', '2026-11-10T00:00:00Z');
  await event('chapter_complete', '2026-11-10T00:00:00Z');
  expect((await cumulativeWorkVisits([1, 2])).get(1)).toEqual({
    viewCount: 1,
    chapterViewCount: 2,
  });
  expect((await cumulativeWorkVisits([1, 2])).get(2)).toEqual({
    viewCount: 0,
    chapterViewCount: 0,
  });
  expect((await cumulativeChapterVisits([11])).get(11)).toBe(2);
  expect(await cumulativeWorkVisits([])).toEqual(new Map());
});

test('北京时间跨年跨月路由、跨分区完读与累计查询保持原统计口径', async () => {
  await event('chapter_view', '2026-11-30T15:59:59.999Z', 1, 11, 1);
  await event('chapter_complete', '2026-11-30T16:00:00Z', 1, 11, 1);
  await event('chapter_view', '2026-12-31T16:00:00Z', 1, 11, 2);

  const locations = await db.query<{ partition: string }>(
    'SELECT tableoid::regclass::text AS partition FROM "AnalyticsEvent" ORDER BY received_at',
  );
  expect(locations.rows.map((row) => row.partition)).toEqual([
    '"AnalyticsEvent_202611"',
    '"AnalyticsEvent_202612"',
    '"AnalyticsEvent_202701"',
  ]);

  const november = await getAnalyticsDashboard({
    start: '2026-11-30',
    end: '2026-11-30',
  });
  expect(november.overview).toMatchObject({
    chapterViews: 1,
    completions: 0,
    attempts: 1,
    completedAttempts: 1,
    completionRate: 1,
  });

  const december = await getAnalyticsWork({ start: '2026-12-01', end: '2026-12-01' }, 1);
  expect(december.work).toMatchObject({ chapterViews: 0, completions: 1 });
  expect((await cumulativeWorkVisits([1])).get(1)?.chapterViewCount).toBe(2);
  expect((await cumulativeChapterVisits([11])).get(11)).toBe(2);
});

test('停留时长跨月聚合且时间范围查询只扫描对应月份分区', async () => {
  for (const [at, durationMs] of [
    ['2026-11-30T15:59:59.999Z', 1000],
    ['2026-11-30T16:00:00Z', 3000],
  ] as const) {
    await event('moelian.site_stay', at, 0, null, null, {
      siteVisitId: uuid(10),
      durationMs,
    });
  }
  const result = await getAnalyticsDashboard({
    start: '2026-11-30',
    end: '2026-12-01',
  });
  expect(result.overview.averageStayMs).toBe(4000);
  expect(result.trend.map((day) => day.averageStayMs)).toEqual([1000, 3000]);

  interface PlanNode {
    'Relation Name'?: string;
    Plans?: Array<PlanNode>;
  }
  const explain = await db.query<{ 'QUERY PLAN': Array<{ Plan: PlanNode }> }>(
    `EXPLAIN (FORMAT JSON)
     SELECT to_char(received_at AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD') AS date,
       properties->>'siteVisitId' AS "visitId",
       sum((properties->>'durationMs')::numeric)::float8 AS "durationMs"
     FROM "AnalyticsEvent"
     WHERE event_type = 'moelian.site_stay'
       AND received_at >= $1::timestamptz
       AND received_at < $2::timestamptz
     GROUP BY date, properties->>'siteVisitId'`,
    ['2026-12-01T00:00:00+08:00', '2027-01-01T00:00:00+08:00'],
  );
  const relations = (plan: PlanNode): Array<string> => [
    ...(plan['Relation Name'] ? [plan['Relation Name']] : []),
    ...(plan.Plans ?? []).flatMap(relations),
  ];
  expect(relations(explain.rows[0]?.['QUERY PLAN'][0]?.Plan ?? {})).toEqual([
    'AnalyticsEvent_202612',
  ]);
});

test('analyticsRows 避免相关子查询 SubPlan 且按起始日期裁剪历史分区，单作品兼容历史分享属性', async () => {
  await event('chapter_view', '2026-11-30T15:00:00Z', 1, 11, 1);
  await event('chapter_view', '2026-12-02T00:00:00Z', 1, 11, 2);
  await event('chapter_complete', '2027-01-02T00:00:00Z', 1, 11, 2);
  await event('moelian.work_share_click', '2026-12-02T01:00:00Z', 0, null, null, { workId: 1 });
  await event('chapter_view', '2026-12-02T02:00:00Z', 2, 21, 3);
  await db.exec('ANALYZE "AnalyticsEvent"');

  const workDetail = await getAnalyticsWork({ start: '2026-12-01', end: '2026-12-07' }, 1);
  expect(workDetail.work).toMatchObject({
    chapterViews: 1,
    attempts: 1,
    completedAttempts: 1,
    shareClicks: 1,
  });

  const captured: Array<Prisma.Sql> = [];
  vi.stubGlobal('useDB', () => ({
    $queryRaw: async (sql: Prisma.Sql) => {
      captured.push(sql);
      return [];
    },
  }));
  await analyticsRows({ start: '2026-12-01', end: '2026-12-07' });
  await analyticsRows({ start: '2026-12-01', end: '2026-12-07' }, 1);

  interface PlanNode {
    'Relation Name'?: string;
    'Parent Relationship'?: string;
    Plans?: Array<PlanNode>;
  }
  const collectRelations = (plan: PlanNode): Array<string> => [
    ...(plan['Relation Name'] ? [plan['Relation Name']] : []),
    ...(plan.Plans ?? []).flatMap(collectRelations),
  ];
  const hasSubPlan = (plan: PlanNode): boolean =>
    plan['Parent Relationship'] === 'SubPlan' || (plan.Plans ?? []).some(hasSubPlan);

  for (const sql of captured) {
    const explain = await db.query<{ 'QUERY PLAN': Array<{ Plan: PlanNode }> }>(
      `EXPLAIN (FORMAT JSON) ${sql.text}`,
      sql.values,
    );
    const plan = explain.rows[0]?.['QUERY PLAN'][0]?.Plan ?? {};
    expect(hasSubPlan(plan)).toBe(false);
    const scanned = collectRelations(plan);
    expect(scanned).toContain('AnalyticsEvent_202612');
    expect(scanned).not.toContain('AnalyticsEvent_202611');
  }
});

test('作品排行与章节明细支持数据库排序、分页与 NULLS LAST，且参数校验上限 50', async () => {
  // 作品 1（漫画一）：1 次带 attempt 的阅读且未完读（completionRate = 0）
  await event('chapter_view', '2026-11-10T01:00:00Z', 1, 11, 1);
  // 作品 2（小说二）：2 次阅读但均无 attempt（completionRate = null）
  await event('chapter_view', '2026-11-10T02:00:00Z', 2, 21, null);
  await event('chapter_view', '2026-11-10T03:00:00Z', 2, 21, null);

  const page1 = await getAnalyticsWorks({
    ...query,
    limit: 1,
    sort: 'chapterViews',
    order: 'desc',
  });
  const page2 = await getAnalyticsWorks({
    ...query,
    page: 2,
    limit: 1,
    sort: 'chapterViews',
    order: 'desc',
  });
  const outOfRange = await getAnalyticsWorks({ ...query, page: 3, limit: 1 });
  expect(page1.total).toBe(2);
  expect(page1.items.map((item) => item.id)).toEqual([2]);
  expect(page2.items.map((item) => item.id)).toEqual([1]);
  expect(outOfRange).toEqual({ items: [], total: 2 });

  // completionRate 为 null 时无论是升序还是降序都排在最后
  const rateAsc = await getAnalyticsWorks({ ...query, sort: 'completionRate', order: 'asc' });
  const rateDesc = await getAnalyticsWorks({ ...query, sort: 'completionRate', order: 'desc' });
  expect(rateAsc.items.map((item) => item.id)).toEqual([1, 2]);
  expect(rateDesc.items.map((item) => item.id)).toEqual([1, 2]);

  // 章节分页与排序（作品 1 有 11: 第一章有 1 次阅读/0%完成率，12: 第二章 0 次阅读/null完成率）
  const chPage1 = await getAnalyticsWorkChapters({ ...query, limit: 1 }, 1);
  const chPage2 = await getAnalyticsWorkChapters({ ...query, page: 2, limit: 1 }, 1);
  const chRateAsc = await getAnalyticsWorkChapters(
    { ...query, sort: 'completionRate', order: 'asc' },
    1,
  );
  const chNoDesc = await getAnalyticsWorkChapters({ ...query, sort: 'no', order: 'desc' }, 1);
  expect(chPage1.total).toBe(2);
  expect(chPage1.items.map((item) => item.id)).toEqual([11]);
  expect(chPage2.items.map((item) => item.id)).toEqual([12]);
  expect(chRateAsc.items.map((item) => item.id)).toEqual([11, 12]);
  expect(chNoDesc.items.map((item) => item.id)).toEqual([12, 11]);

  expect(AnalyticsWorksQuery.safeParse({ ...query, limit: 51 }).success).toBe(false);
  expect(AnalyticsChaptersQuery.safeParse({ ...query, limit: 51 }).success).toBe(false);
});

test('日期校验拒绝倒序、非法日期、超长范围，并按北京时间生成查询边界', () => {
  expect(AnalyticsQuery.safeParse({ start: '2026-02-30', end: '2026-03-01' }).success).toBe(false);
  expect(AnalyticsQuery.safeParse({ start: '2026-11-11', end: '2026-11-10' }).success).toBe(false);
  expect(AnalyticsQuery.safeParse({ start: '2020-01-01', end: '2026-11-10' }).success).toBe(false);
  expect(analyticsBounds(query)).toEqual({
    start: new Date('2026-11-09T16:00:00Z'),
    end: new Date('2026-11-11T16:00:00Z'),
  });
});
