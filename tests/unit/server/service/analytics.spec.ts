import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import type { Prisma } from '_db';
import { AnalyticsQuery } from '#shared/dto/admin/analytics';
import {
	getAnalyticsDashboard,
	getAnalyticsWork,
} from '~/server/service/analytics';
import {
	analyticsBounds,
	cumulativeWorkVisits,
	cumulativeChapterVisits,
} from '~/server/repository/analytics';
import { requireAnalyticsAdmin } from '~/server/utils/analytics-auth';
import { formatVisitCount } from '~/utils/formatVisitCount';
import type { H3Event } from 'h3';

const db = new PGlite();
const query = { start: '2026-11-10', end: '2026-11-11' };
let eventId = 0;
const uuid = (n: number) =>
	`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
async function event(
	type: string,
	at: string,
	work = 1,
	chapter: number | null = 11,
	attempt: number | null = null,
	properties = {},
	session = 100,
) {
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
}
beforeAll(async () => {
	await db.exec(`CREATE TYPE "ContentType" AS ENUM ('Manga','Novel');
 CREATE TABLE "Work" (id integer PRIMARY KEY, title text, content_type "ContentType", deleted_at timestamptz);
 CREATE TABLE "Chapter" (id integer PRIMARY KEY, work_id integer, title text, no integer, priority integer DEFAULT 0, deleted_at timestamptz);
 CREATE TABLE "AnalyticsEvent" (id bigserial PRIMARY KEY, event_id uuid, event_type text, work_id integer, chapter_id integer, reading_attempt_id uuid, reading_session_id uuid, received_at timestamptz, properties jsonb);
 INSERT INTO "Work" VALUES (1,'漫画一','Manga',null),(2,'小说二','Novel',null),(3,'已删除','Manga',now());
 INSERT INTO "Chapter" (id,work_id,title,no) VALUES (11,1,'第一章',1),(12,1,'第二章',2),(21,2,'小说第一章',1);`);
}, 30000);
afterAll(() => db.close());
beforeEach(async () => {
	await db.exec('TRUNCATE "AnalyticsEvent"');
	vi.stubGlobal('useDB', () => ({
		$queryRaw: async (sql: Prisma.Sql) =>
			(await db.query(sql.text, sql.values)).rows,
		work: {
			findMany: async ({
				where,
			}: {
				where: { id?: number; content_type?: string };
			}) =>
				(
					await db.query(
						`SELECT id,title,content_type FROM "Work" WHERE deleted_at IS NULL AND ($1::integer IS NULL OR id=$1) AND ($2::text IS NULL OR content_type::text=$2)`,
						[where.id ?? null, where.content_type ?? null],
					)
				).rows,
		},
		chapter: {
			findMany: async ({ where }: { where: { work_id: number } }) =>
				(
					await db.query(
						'SELECT id,title,no FROM "Chapter" WHERE work_id=$1 AND deleted_at IS NULL ORDER BY no',
						[where.work_id],
					)
				).rows,
		},
		analyticsEvent: {
			groupBy: async ({
				by,
				where,
			}: {
				by: string[];
				where: { work_id?: { in: number[] }; chapter_id?: { in: number[] } };
			}) => {
				if (by.includes('event_type'))
					return (
						await db.query<{
							work_id: number;
							event_type: string;
							count: number;
						}>(
							"SELECT work_id,event_type,count(*)::integer AS count FROM \"AnalyticsEvent\" WHERE work_id=ANY($1) AND event_type IN ('chapter_view','work_detail_view') GROUP BY work_id,event_type",
							[where.work_id.in],
						)
					).rows.map((row) => ({ ...row, _count: { _all: row.count } }));
				return (
					await db.query<{ chapter_id: number; count: number }>(
						'SELECT chapter_id,count(*)::integer AS count FROM "AnalyticsEvent" WHERE chapter_id=ANY($1) AND event_type=\'chapter_view\' GROUP BY chapter_id',
						[where.chapter_id.in],
					)
				).rows.map((row) => ({ ...row, _count: { _all: row.count } }));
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
	expect(manga.works.map((work) => work.id)).toEqual([1]);
	expect(manga.trend.map((day) => [day.date, day.chapterViews])).toEqual([
		['2026-11-10', 1],
		['2026-11-11', 0],
	]);
	const novel = await getAnalyticsDashboard({ ...query, type: 'Novel' });
	expect(novel.overview.chapterViews).toBe(2);
	expect(novel.works.map((work) => work.id)).toEqual([2]);
	const detail = await getAnalyticsWork(query, 1);
	expect(detail.chapters.map((chapter) => chapter.chapterViews)).toEqual([
		1, 0,
	]);
	await expect(
		getAnalyticsWork({ ...query, type: 'Novel' }, 1),
	).rejects.toThrow();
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
	expect(result.trend[0].completionRate).toBe(0.5);
});

test('分享读取历史 properties，小说安利独立统计，非法扩展 ID 不影响查询', async () => {
	await event(
		'moelian.work_share_click',
		'2026-11-10T00:00:00Z',
		0,
		null,
		null,
		{ workId: 1 },
	);
	await event(
		'moelian.work_share_click',
		'2026-11-10T00:00:00Z',
		0,
		null,
		null,
		{ workId: 2, chapterId: 21 },
	);
	await event(
		'moelian.novel_quote_share_click',
		'2026-11-10T00:00:00Z',
		0,
		null,
		null,
		{ workId: 2, chapterId: 21 },
	);
	await event(
		'moelian.work_share_click',
		'2026-11-10T00:00:00Z',
		0,
		null,
		null,
		{ workId: 'invalid' },
	);
	await event(
		'moelian.work_share_click',
		'2026-11-10T00:00:00Z',
		0,
		null,
		null,
		{ workId: 9999999999, chapterId: 9999999999 },
	);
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
	const work = await getAnalyticsWork(query, 1);
	expect(work.chapters).toHaveLength(2);
	expect(
		work.chapters.every((chapter) => chapter.completionRate === null),
	).toBe(true);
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

test('日期校验拒绝倒序、非法日期、超长范围，并按北京时间生成查询边界', () => {
	expect(
		AnalyticsQuery.safeParse({ start: '2026-02-30', end: '2026-03-01' })
			.success,
	).toBe(false);
	expect(
		AnalyticsQuery.safeParse({ start: '2026-11-11', end: '2026-11-10' })
			.success,
	).toBe(false);
	expect(
		AnalyticsQuery.safeParse({ start: '2020-01-01', end: '2026-11-10' })
			.success,
	).toBe(false);
	expect(analyticsBounds(query)).toEqual({
		start: new Date('2026-11-09T16:00:00Z'),
		end: new Date('2026-11-11T16:00:00Z'),
	});
});

test('统计权限拒绝普通用户及无角色会话，仅接受超级管理员', async () => {
	const session = vi.fn();
	vi.stubGlobal('requireUserSession', session);
	const request = {} as H3Event;
	session.mockResolvedValue({ user: { role: 'Normal' } });
	await expect(requireAnalyticsAdmin(request)).rejects.toThrow();
	session.mockResolvedValue({ user: {} });
	await expect(requireAnalyticsAdmin(request)).rejects.toThrow();
	session.mockRejectedValue(new Error('unauthenticated'));
	await expect(requireAnalyticsAdmin(request)).rejects.toThrow();
	session.mockResolvedValue({ user: { role: 'SuperAdmin' } });
	await expect(requireAnalyticsAdmin(request)).resolves.toBeUndefined();
});

test('访问次数达到一万后使用 k，最多一位小数', () => {
	expect([0, 9999, 10000, 12500, 20000, 1000000].map(formatVisitCount)).toEqual(
		['0', '9999', '10k', '12.5k', '20k', '1000k'],
	);
});

test('排行先按全量指标排序再分页，概览与每日趋势不受分页影响', async () => {
	const filters = { start: '2026-11-12', end: '2026-11-18', limit: 1 };
	const first = await getAnalyticsDashboard({
		...filters,
		sort: 'title',
		order: 'asc',
	});
	const second = await getAnalyticsDashboard({
		...filters,
		page: 2,
		sort: 'title',
		order: 'asc',
	});
	const reversed = await getAnalyticsDashboard({
		...filters,
		sort: 'title',
		order: 'desc',
	});
	expect(first.worksTotal).toBe(2);
	expect(first.works).toHaveLength(1);
	expect(second.works).toHaveLength(1);
	expect(second.works[0].id).not.toBe(first.works[0].id);
	expect(reversed.works).toEqual(second.works);
	expect(second.overview).toEqual(first.overview);
	expect(second.trend).toEqual(first.trend);
	expect(AnalyticsQuery.safeParse({ ...filters, limit: 51 }).success).toBe(
		false,
	);
});
