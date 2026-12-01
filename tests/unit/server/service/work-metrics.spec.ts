import { beforeEach, expect, test, vi } from 'vitest';

import { refreshWorkMetrics } from '#server/repository/work-metrics';
import { scheduledWorkMetrics } from '#server/service/work-metrics';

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
  await scheduledWorkMetrics.run(date('2026-12-01T05:05:00+08:00'));
  expect(vi.mocked(refreshWorkMetrics).mock.calls.map(([window]) => window)).toEqual([
    earlyHour,
    yesterday,
  ]);

  await scheduledWorkMetrics.run(date('2026-12-01T06:05:00+08:00'));
  expect(refreshWorkMetrics).toHaveBeenCalledTimes(3);
  expect(refreshWorkMetrics).toHaveBeenNthCalledWith(3, nextHour);
});

test('昨日校准失败后，下次调度只汇总新小时', async () => {
  const error = new Error('校准失败');
  vi.mocked(refreshWorkMetrics).mockResolvedValueOnce(undefined).mockRejectedValueOnce(error);

  await expect(scheduledWorkMetrics.run(date('2026-12-01T05:05:00+08:00'))).rejects.toThrow(error);
  await scheduledWorkMetrics.run(date('2026-12-01T06:05:00+08:00'));
  expect(vi.mocked(refreshWorkMetrics).mock.calls.map(([window]) => window)).toEqual([
    earlyHour,
    yesterday,
    nextHour,
  ]);
});

test('漏跑 05:05 后，下一轮只汇总上一完整小时', async () => {
  await scheduledWorkMetrics.run(date('2026-12-01T06:05:00+08:00'));
  expect(refreshWorkMetrics).toHaveBeenCalledExactlyOnceWith(nextHour);
});

test('上一小时汇总失败后，仍然尝试校准昨天', async () => {
  const error = new Error('小时汇总失败');
  vi.mocked(refreshWorkMetrics).mockRejectedValueOnce(error);
  await expect(scheduledWorkMetrics.run(date('2026-12-01T05:05:00+08:00'))).rejects.toThrow(error);
  expect(refreshWorkMetrics).toHaveBeenNthCalledWith(2, yesterday);
});

test('启动补算跨越自然日，并从最早受影响自然日零点重建日汇总', async () => {
  await scheduledWorkMetrics.recover(date('2026-12-01T14:04:00+08:00'));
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

test('启动补算失败后，小时调度仍只汇总上一完整小时', async () => {
  vi.mocked(refreshWorkMetrics).mockRejectedValueOnce(new Error('数据库暂不可用'));
  await expect(scheduledWorkMetrics.recover(date('2026-12-01T05:06:00+08:00'))).rejects.toThrow(
    '数据库暂不可用',
  );
  vi.mocked(refreshWorkMetrics).mockClear();

  await scheduledWorkMetrics.run(date('2026-12-01T06:05:00+08:00'));
  expect(refreshWorkMetrics).toHaveBeenCalledExactlyOnceWith(nextHour);
});
