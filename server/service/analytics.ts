import { DAY_MS, formatBeijingDate } from '#shared/beijingDate';
import type {
	AnalyticsQuery,
	AnalyticsMetrics,
	AnalyticsDay,
	AnalyticsDashboard,
	AnalyticsWorkDetail,
} from '#shared/dto/admin/analytics';
import { getPresignedReadUrl } from '~/server/service/cos';
import * as dao from '~/server/repository/analytics';
import { DATA_NOT_EXISTS } from '~/server/types/business_exception';

export {
	cumulativeWorkVisits as workVisitCounts,
	cumulativeChapterVisits as chapterVisitCounts,
} from '~/server/repository/analytics';

export const emptyMetrics = (): AnalyticsMetrics => ({
	detailViews: 0,
	chapterViews: 0,
	completions: 0,
	attempts: 0,
	completedAttempts: 0,
	completionRate: null,
	shareClicks: 0,
	quoteClicks: 0,
});
export function totalMetrics(rows: dao.MetricRow[]): AnalyticsMetrics {
	const total = emptyMetrics();
	for (const row of rows) {
		total.detailViews += row.detailViews;
		total.chapterViews += row.chapterViews;
		total.completions += row.completions;
		total.attempts += row.attempts;
		total.completedAttempts += row.completedAttempts;
		total.shareClicks += row.shareClicks;
		total.quoteClicks += row.quoteClicks;
	}
	total.completionRate = total.attempts
		? total.completedAttempts / total.attempts
		: null;
	return total;
}
function averageStay(rows: dao.StayRow[]) {
	const visits = new Map<string, number>();
	for (const row of rows)
		if (row.durationMs > 0)
			visits.set(row.visitId, (visits.get(row.visitId) ?? 0) + row.durationMs);
	return visits.size
		? [...visits.values()].reduce((a, b) => a + b, 0) / visits.size
		: null;
}
function groupRows<T, K>(rows: T[], key: (row: T) => K): Map<K, T[]> {
	const grouped = new Map<K, T[]>();
	for (const row of rows) {
		const value = key(row);
		const group = grouped.get(value);
		if (group) group.push(row);
		else grouped.set(value, [row]);
	}
	return grouped;
}
export function buildTrend(
	query: AnalyticsQuery,
	rows: dao.MetricRow[],
	stays: dao.StayRow[] = [],
): AnalyticsDay[] {
	const { start, end } = dao.analyticsBounds(query);
	const result: AnalyticsDay[] = [];
	const rowsByDate = groupRows(rows, (row) => row.date);
	const staysByDate = groupRows(stays, (row) => row.date);
	for (let time = start.getTime(); time < end.getTime(); time += DAY_MS) {
		const date = formatBeijingDate(new Date(time));
		result.push({
			date,
			...totalMetrics(rowsByDate.get(date) ?? []),
			averageStayMs: averageStay(staysByDate.get(date) ?? []),
		});
	}
	return result;
}
export async function getAnalyticsDashboard(
	query: AnalyticsQuery,
): Promise<AnalyticsDashboard> {
	const [works, rows, stays] = await Promise.all([
		dao.analyticsWorks(query),
		dao.analyticsRows(query),
		dao.analyticsStay(query),
	]);
	const rowsByWork = groupRows(rows, (row) => row.workId);
	const ranked = works.map((work) => ({
		id: work.id,
		title: work.title,
		cover: work.Cover,
		type: work.content_type,
		...totalMetrics(rowsByWork.get(work.id) ?? []),
	}));
	const sort = query.sort ?? 'chapterViews';
	const direction = query.order === 'asc' ? 1 : -1;
	const offset = ((query.page ?? 1) - 1) * (query.limit ?? 10);
	ranked.sort((left, right) => {
		const a = left[sort];
		const b = right[sort];
		if (a === b) return left.id - right.id;
		if (a === null) return 1;
		if (b === null) return -1;
		const comparison =
			typeof a === 'string' && typeof b === 'string'
				? a.localeCompare(b, 'zh-CN')
				: Number(a) - Number(b);
		return comparison * direction || left.id - right.id;
	});
	return {
		overview: { ...totalMetrics(rows), averageStayMs: averageStay(stays) },
		trend: buildTrend(query, rows, stays),
		works: ranked
			.slice(offset, offset + (query.limit ?? 10))
			.map(({ cover, ...work }) => ({
				...work,
				coverUrl: cover ? getPresignedReadUrl({ key: cover.key }) : null,
			})),
		worksTotal: ranked.length,
	};
}
export async function getAnalyticsWork(
	query: AnalyticsQuery,
	id: number,
): Promise<AnalyticsWorkDetail> {
	const [[work], rows, chapters] = await Promise.all([
		dao.analyticsWorks(query, id),
		dao.analyticsRows(query, id),
		dao.analyticsChapters(id),
	]);
	if (!work) throw new DATA_NOT_EXISTS();
	const rowsByChapter = groupRows(rows, (row) => row.chapterId);
	return {
		work: {
			id,
			title: work.title,
			type: work.content_type,
			...totalMetrics(rows),
		},
		trend: buildTrend(query, rows),
		chapters: chapters.map((chapter) => ({
			...chapter,
			...totalMetrics(rowsByChapter.get(chapter.id) ?? []),
		})),
	};
}
