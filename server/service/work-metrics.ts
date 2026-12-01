import { refreshWorkHourlyMetrics } from '#server/repository/work-metrics';
import { HOUR_MS } from '#shared/beijingDate';

/** 汇总上一整点小时的作品阅读指标。 */
export const runHourlyWorkMetrics = async (now = new Date()): Promise<Date> => {
  const currentHourMs = Math.floor(now.getTime() / HOUR_MS) * HOUR_MS;
  const prevHourStart = new Date(currentHourMs - HOUR_MS);
  await refreshWorkHourlyMetrics(prevHourStart);
  return prevHourStart;
};
