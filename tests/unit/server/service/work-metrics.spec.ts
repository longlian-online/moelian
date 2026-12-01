import { beforeEach, expect, test, vi } from 'vitest';

import { refreshWorkMetrics } from '#server/repository/work-metrics';
import { createScheduledWorkMetricsRunner } from '#server/service/work-metrics';

vi.mock('#server/repository/work-metrics', () => ({
  refreshWorkMetrics: vi.fn<typeof refreshWorkMetrics>(),
}));
beforeEach(() => vi.resetAllMocks());

const date = (time: string) => new Date(time);

const readyRunner = async () => {
  const runner = createScheduledWorkMetricsRunner();
  await runner.recover(date('2026-12-01T04:05:00+08:00'));
  vi.mocked(refreshWorkMetrics).mockClear();
  return runner.run;
};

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
  const run = await readyRunner();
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
  const run = await readyRunner();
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
  const run = await readyRunner();
  await run(date('2026-12-01T06:05:00+08:00'));
  await run(date('2026-12-01T06:05:10+08:00'));
  expect(vi.mocked(refreshWorkMetrics).mock.calls.map(([window]) => window)).toEqual([
    earlyHour,
    yesterday,
    nextHour,
  ]);
});

test('启动补算跨越自然日，并从最早受影响自然日零点重建日汇总', async () => {
  await createScheduledWorkMetricsRunner().recover(date('2026-12-01T14:04:00+08:00'));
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

test('启动补算失败后，调度先重试补算再汇总最新小时', async () => {
  const runner = createScheduledWorkMetricsRunner();
  vi.mocked(refreshWorkMetrics).mockRejectedValueOnce(new Error('数据库暂不可用'));
  await expect(runner.recover(date('2026-12-01T05:06:00+08:00'))).rejects.toThrow('数据库暂不可用');
  await runner.run(date('2026-12-01T06:05:00+08:00'));

  const windows = vi.mocked(refreshWorkMetrics).mock.calls.map(([window]) => window);
  expect(windows.at(-2)).toEqual({ ...earlyHour, start: yesterday.end, rebuildDay: true });
  expect(windows.at(-1)).toEqual(nextHour);
});

test('重叠执行只消费一次队首，并保留失败窗口供下一轮重试', async () => {
  const run = await readyRunner();
  const blocked = Promise.withResolvers<void>();
  vi.mocked(refreshWorkMetrics)
    .mockImplementationOnce(() => blocked.promise)
    .mockRejectedValueOnce(new Error('校准失败'));

  const first = run(date('2026-12-01T05:05:00+08:00'));
  const overlapping = run(date('2026-12-01T06:05:00+08:00'));
  blocked.resolve();
  await expect(Promise.all([first, overlapping])).rejects.toThrow('校准失败');
  await run(date('2026-12-01T06:05:10+08:00'));
  expect(vi.mocked(refreshWorkMetrics).mock.calls.map(([window]) => window)).toEqual([
    earlyHour,
    yesterday,
    yesterday,
    nextHour,
  ]);
});

test('启动补算成功后首轮触发漏跑，下一轮从补算截止整点继续', async () => {
  const runner = createScheduledWorkMetricsRunner();
  await runner.recover(date('2026-12-01T12:50:00+08:00'));
  vi.mocked(refreshWorkMetrics).mockClear();

  await runner.run(date('2026-12-01T14:05:00+08:00'));
  expect(vi.mocked(refreshWorkMetrics).mock.calls.map(([window]) => window)).toEqual([
    {
      start: date('2026-12-01T12:00:00+08:00'),
      end: date('2026-12-01T13:00:00+08:00'),
      rebuildDay: false,
    },
    {
      start: date('2026-12-01T13:00:00+08:00'),
      end: date('2026-12-01T14:00:00+08:00'),
      rebuildDay: false,
    },
  ]);
});
