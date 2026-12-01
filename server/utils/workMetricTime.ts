export const WORK_METRIC_HOUR_MS = 60 * 60 * 1000;

// :05 前仍以此前轮次的整点为止，留时间给整点前尚未落库的事件。
export const workMetricsWindowEnd = (now: Date) => {
  const eligibleTime = now.getTime() - 5 * 60 * 1000;
  return new Date(Math.floor(eligibleTime / WORK_METRIC_HOUR_MS) * WORK_METRIC_HOUR_MS);
};
