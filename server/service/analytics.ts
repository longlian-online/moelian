import * as dao from '#server/repository/analytics';
import { getPresignedReadUrl } from '#server/service/cos';
import { DATA_NOT_EXISTS } from '#server/types/business_exception';
import { DAY_MS, formatBeijingDate } from '#shared/beijingDate';
import type {
  AnalyticsChapterList,
  AnalyticsChaptersQuery,
  AnalyticsDashboard,
  AnalyticsDay,
  AnalyticsMetrics,
  AnalyticsQuery,
  AnalyticsWorkDetail,
  AnalyticsWorkList,
  AnalyticsWorksQuery,
} from '#shared/dto/admin/analytics';

export {
  cumulativeWorkVisits as workVisitCounts,
  cumulativeChapterVisits as chapterVisitCounts,
} from '#server/repository/analytics';

const emptyMetrics = (): AnalyticsMetrics => ({
  detailViews: 0,
  chapterViews: 0,
  completions: 0,
  attempts: 0,
  completedAttempts: 0,
  completionRate: null,
  shareClicks: 0,
  quoteClicks: 0,
});
const totalMetrics = (rows: Array<dao.MetricRow>): AnalyticsMetrics => {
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
const buildTrend = (
  query: AnalyticsQuery,
  rows: Array<dao.DailyMetricRow>,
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
  const [rows, stays] = await Promise.all([dao.analyticsRows(query), dao.analyticsStay(query)]);
  return {
    overview: { ...totalMetrics(rows), averageStayMs: averageStay(stays) },
    trend: buildTrend(query, rows, stays),
  };
};

export const getAnalyticsWorks = async (query: AnalyticsWorksQuery): Promise<AnalyticsWorkList> => {
  const [rows, total] = await Promise.all([
    dao.analyticsWorkRankPage(query),
    dao.countAnalyticsWorks(query),
  ]);
  const items: AnalyticsWorkList['items'] = [];
  for (const { coverKey, ...work } of rows) {
    items.push({
      ...work,
      coverUrl: coverKey ? getPresignedReadUrl({ key: coverKey }) : null,
    });
  }
  return { items, total };
};

export const getAnalyticsWork = async (
  query: AnalyticsQuery,
  id: number,
): Promise<AnalyticsWorkDetail> => {
  const [work, rows] = await Promise.all([
    dao.analyticsWorkById(query, id),
    dao.analyticsRows(query, id),
  ]);
  if (!work) throw new DATA_NOT_EXISTS();
  return {
    work: {
      id,
      title: work.title,
      type: work.content_type,
      ...totalMetrics(rows),
    },
    trend: buildTrend(query, rows),
  };
};

export const getAnalyticsWorkChapters = async (
  query: AnalyticsChaptersQuery,
  id: number,
): Promise<AnalyticsChapterList> => {
  const work = await dao.analyticsWorkById(query, id);
  if (!work) throw new DATA_NOT_EXISTS();
  const [items, total] = await Promise.all([
    dao.analyticsChapterPage(query, id),
    dao.countAnalyticsChapters(id),
  ]);
  return { items, total };
};
