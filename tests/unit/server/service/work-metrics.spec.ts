import { beforeEach, expect, test, vi } from 'vitest';

import { refreshWorkMetrics } from '#server/repository/work-metrics';
import {
  createScheduledWorkMetricsRunner,
  recoverRecentWorkMetrics,
} from '#server/service/work-metrics';

vi.mock('#server/repository/work-metrics', () => ({
  refreshWorkMetrics: vi.fn<typeof refreshWorkMetrics>(),
}));
beforeEach(() => vi.resetAllMocks());

const date = (time: string) => new Date(time);

const earlyHour = {
  start: date('2026-12-01T04:00:00+08:00'),
  end: date('2026-12-01T05:00:00+08:00'),
  rebuildDay: false,
};
const yesterday = {
  start: date('2026-11-30T00:00:00+08:00'),
  end: date('2026-12-01T00:00:00+08:00'),
  rebuildDay: true,
};
const nextHour = {
  start: date('2026-12-01T05:00:00+08:00'),
  end: date('2026-12-01T06:00:00+08:00'),
  rebuildDay: false,
};

test('北京时间 05:05 的同一次调度先汇总上一小时，再校准昨天', async () => {
  const run = createScheduledWorkMetricsRunner();
  await run(date('2026-12-01T05:05:00+08:00'));
  expect(vi.mocked(refreshWorkMetrics).mock.calls.map(([window]) => window)).toEqual([
    earlyHour,
    yesterday,
  ]);

  await run(date('2026-12-01T06:05:00+08:00'));
  expect(refreshWorkMetrics).toHaveBeenCalledTimes(3);
  expect(refreshWorkMetrics).toHaveBeenNthCalledWith(3, nextHour);
});

test('昨日校准失败后，下次调度重试校准并汇总新小时', async () => {
  const run = createScheduledWorkMetricsRunner();
  const error = new Error('校准失败');
  vi.mocked(refreshWorkMetrics).mockResolvedValueOnce(undefined).mockRejectedValueOnce(error);

  await expect(run(date('2026-12-01T05:05:00+08:00'))).rejects.toThrow(error);
  await run(date('2026-12-01T06:05:00+08:00'));
  expect(vi.mocked(refreshWorkMetrics).mock.calls.map(([window]) => window)).toEqual([
    earlyHour,
    yesterday,
    yesterday,
    nextHour,
  ]);
});

test('调度跳过一轮后补齐错过的小时，并避免重复处理同一小时', async () => {
  const run = createScheduledWorkMetricsRunner();
  await run(date('2026-12-01T04:05:00+08:00'));
  await run(date('2026-12-01T06:05:00+08:00'));
  await run(date('2026-12-01T06:05:10+08:00'));
  expect(
    vi
      .mocked(refreshWorkMetrics)
      .mock.calls.slice(1)
      .map(([window]) => window),
  ).toEqual([earlyHour, yesterday, nextHour]);
});

test('启动补算跨越自然日，并从最早受影响自然日零点重建日汇总', async () => {
  await recoverRecentWorkMetrics(date('2026-12-01T14:04:00+08:00'));
  expect(vi.mocked(refreshWorkMetrics).mock.calls.map(([window]) => window)).toEqual([
    {
      start: date('2026-11-29T00:00:00+08:00'),
      end: date('2026-11-30T00:00:00+08:00'),
      rebuildDay: true,
    },
    {
      start: date('2026-11-30T00:00:00+08:00'),
      end: date('2026-12-01T00:00:00+08:00'),
      rebuildDay: true,
    },
    {
      start: date('2026-12-01T00:00:00+08:00'),
      end: date('2026-12-01T13:00:00+08:00'),
      rebuildDay: true,
    },
  ]);
});
