import { refreshWorkDailyMetrics } from '#server/repository/work-metrics';
import { DAY_MS, formatBeijingDate } from '#shared/beijingDate';

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAILY_AGGREGATION_HOUR = 5;

/** 仅在北京时间 05:xx 时汇总昨日全天作品阅读指标，避免依赖容器进程时区。 */
export const runDailyWorkMetrics = async (now = new Date()): Promise<string | null> => {
  const beijingHour = new Date(now.getTime() + BEIJING_OFFSET_MS).getUTCHours();
  if (beijingHour !== DAILY_AGGREGATION_HOUR) return null;
  const yesterday = formatBeijingDate(new Date(now.getTime() - DAY_MS));
  await refreshWorkDailyMetrics(yesterday);
  return yesterday;
};
