import {
	cumulativeWorkVisits,
	cumulativeChapterVisits,
} from '~/server/repository/analytics';
export async function workVisitCounts(ids: number[]) {
	return cumulativeWorkVisits(ids);
}
export async function chapterVisitCounts(ids: number[]) {
	return cumulativeChapterVisits(ids);
}
