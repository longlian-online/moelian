import { DAY_MS, formatBeijingDate } from '#shared/beijingDate';
import type {
  AnalyticsDashboard,
  AnalyticsDay,
  AnalyticsMetrics,
  AnalyticsQuery,
  AnalyticsWorkDetail,
} from '#shared/dto/admin/analytics';
import * as dao from '~/server/repository/analytics';
import { getPresignedReadUrl } from '~/server/service/cos';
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
export const totalMetrics = (rows: Array<dao.MetricRow>): AnalyticsMetrics => {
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
  total.completionRate = total.attempts ? total.completedAttempts / total.attempts : null;
  return total;
};
const averageStay = (rows: Array<dao.StayRow>) => {
  const visits = new Map<string, number>();
  for (const row of rows)
    if (row.durationMs > 0)
      visits.set(row.visitId, (visits.get(row.visitId) ?? 0) + row.durationMs);
  return visits.size ? [...visits.values()].reduce((a, b) => a + b, 0) / visits.size : null;
};
const groupRows = <T, K>(rows: Array<T>, key: (row: T) => K): Map<K, Array<T>> => {
  const grouped = new Map<K, Array<T>>();
  for (const row of rows) {
    const value = key(row);
    const group = grouped.get(value);
    if (group) group.push(row);
    else grouped.set(value, [row]);
  }
  return grouped;
};
export const buildTrend = (
  query: AnalyticsQuery,
  rows: Array<dao.MetricRow>,
  stays: Array<dao.StayRow> = [],
): Array<AnalyticsDay> => {
  const { start, end } = dao.analyticsBounds(query);
  const result: Array<AnalyticsDay> = [];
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
};
export const getAnalyticsDashboard = async (query: AnalyticsQuery): Promise<AnalyticsDashboard> => {
  const [works, rows, stays] = await Promise.all([
    dao.analyticsWorks(query),
    dao.analyticsRows(query),
    dao.analyticsStay(query),
  ]);
  const rowsByWork = groupRows(rows, (row) => row.workId);
  const workItems: AnalyticsDashboard['works'] = [];
  for (const work of works) {
    workItems.push({
      id: work.id,
      title: work.title,
      coverUrl: work.Cover ? getPresignedReadUrl({ key: work.Cover.key }) : null,
      type: work.content_type,
      ...totalMetrics(rowsByWork.get(work.id) ?? []),
    });
  }
  return {
    overview: { ...totalMetrics(rows), averageStayMs: averageStay(stays) },
    trend: buildTrend(query, rows, stays),
    works: workItems,
  };
};
export const getAnalyticsWork = async (
  query: AnalyticsQuery,
  id: number,
): Promise<AnalyticsWorkDetail> => {
  const [[work], rows, chapters] = await Promise.all([
    dao.analyticsWorks(query, id),
    dao.analyticsRows(query, id),
    dao.analyticsChapters(id),
  ]);
  if (!work) throw new DATA_NOT_EXISTS();
  const rowsByChapter = groupRows(rows, (row) => row.chapterId);
  const chapterItems: AnalyticsWorkDetail['chapters'] = [];
  for (const chapter of chapters) {
    chapterItems.push({
      ...chapter,
      ...totalMetrics(rowsByChapter.get(chapter.id) ?? []),
    });
  }
  return {
    work: {
      id,
      title: work.title,
      type: work.content_type,
      ...totalMetrics(rows),
    },
    trend: buildTrend(query, rows),
    chapters: chapterItems,
  };
};
