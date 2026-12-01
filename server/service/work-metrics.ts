import { refreshWorkMetrics } from '#server/repository/work-metrics';
import { WORK_METRIC_HOUR_MS, workMetricsWindowEnd } from '#server/utils/workMetricTime';
import { beijingDayStart, DAY_MS, formatBeijingDate } from '#shared/beijingDate';

const recoveryRangeMs = 2 * DAY_MS;

const dailyCalibrationHour = 5;

const windowsForHour = (hourEnd: number) => {
  const end = new Date(hourEnd);
  const windows = [{ start: new Date(hourEnd - WORK_METRIC_HOUR_MS), end, rebuildDay: false }];
  const today = beijingDayStart(formatBeijingDate(end)).getTime();
  // 05:05 额外校准昨天，使用独立的数据库事务。
  if (hourEnd === today + dailyCalibrationHour * WORK_METRIC_HOUR_MS) {
    windows.push({ start: new Date(today - DAY_MS), end: new Date(today), rebuildDay: true });
  }
  return windows;
};

const recoverRecentWorkMetrics = async (now = new Date()) => {
  const end = workMetricsWindowEnd(now);
  // 从最早时间所在自然日的零点开始，确保生成的日汇总包含当天全部小时。
  const start = beijingDayStart(formatBeijingDate(new Date(end.getTime() - recoveryRangeMs)));
  for (let time = start.getTime(); time < end.getTime(); time += DAY_MS) {
    // eslint-disable-next-line no-await-in-loop -- 按日独立提交，避免并行争用同一把事务锁。
    await refreshWorkMetrics({
      start: new Date(time),
      end: new Date(Math.min(time + DAY_MS, end.getTime())),
      rebuildDay: true,
    });
  }
};

const run = async (now = new Date()) => {
  const errors: Array<unknown> = [];
  for (const window of windowsForHour(workMetricsWindowEnd(now).getTime())) {
    try {
      // eslint-disable-next-line no-await-in-loop -- 先尝试小时汇总，再独立尝试昨日校准。
      await refreshWorkMetrics(window);
    } catch (error) {
      errors.push(error);
    }
  }

  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, '小时汇总和昨日校准均失败');
};

export const scheduledWorkMetrics = { recover: recoverRecentWorkMetrics, run };
