import { refreshWorkMetrics } from '#server/repository/work-metrics';
import { WORK_METRIC_HOUR_MS, workMetricsWindowEnd } from '#server/utils/workMetricTime';
import { beijingDayStart, DAY_MS, formatBeijingDate } from '#shared/beijingDate';

const recoveryRangeMs = 2 * DAY_MS;

const dailyCalibrationHour = 5;

const windowsForHour = (hourEnd: number) => {
  const end = new Date(hourEnd);
  const windows = [{ start: new Date(hourEnd - WORK_METRIC_HOUR_MS), end, rebuildDay: false }];
  const today = beijingDayStart(formatBeijingDate(end)).getTime();
  // 05:05 先提交今天的小时汇总。昨天校准失败时，下一轮只需重试校准。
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

export const createScheduledWorkMetricsRunner = () => {
  const pending: ReturnType<typeof windowsForHour> = [];
  // 入队后即推进游标，补上漏跑的小时，同时避免把待重试的窗口再次入队。
  let lastQueuedHourEnd: number | undefined;

  let recovery: Promise<void> | undefined;
  let inFlight: Promise<void> | undefined;

  const recover = (now = new Date()) =>
    (recovery ??= recoverRecentWorkMetrics(now).catch((error: unknown) => {
      recovery = undefined;
      throw error;
    }));

  const drain = async (oldestHourEnd: number) => {
    for (let window = pending[0]; window; window = pending[0]) {
      if (window.rebuildDay || window.end.getTime() >= oldestHourEnd) {
        // eslint-disable-next-line no-await-in-loop -- 提交后才移除窗口，失败时保留到下一轮。
        await refreshWorkMetrics(window);
      }
      pending.shift();
    }
  };

  const run = (now = new Date()) => {
    const hourEnd = workMetricsWindowEnd(now).getTime();
    const oldestHourEnd = hourEnd - recoveryRangeMs + WORK_METRIC_HOUR_MS;
    const firstHourEnd = Math.max(
      oldestHourEnd,
      (lastQueuedHourEnd ?? hourEnd - WORK_METRIC_HOUR_MS) + WORK_METRIC_HOUR_MS,
    );
    for (let end = firstHourEnd; end <= hourEnd; end += WORK_METRIC_HOUR_MS) {
      pending.push(...windowsForHour(end));
      lastQueuedHourEnd = end;
    }

    // 补算成功后才能重算日汇总，否则遗漏的小时会使当日计数偏小。
    return (inFlight ??= recover(new Date(now.getTime() - WORK_METRIC_HOUR_MS))
      .then(() => drain(oldestHourEnd))
      .finally(() => {
        inFlight = undefined;
      }));
  };

  return { recover, run };
};

export const scheduledWorkMetrics = createScheduledWorkMetricsRunner();
