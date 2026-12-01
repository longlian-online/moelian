import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type * as WorkMetricsRepo from '#server/repository/work-metrics';
import { refreshWorkHourlyMetrics } from '#server/repository/work-metrics';
import { runHourlyWorkMetrics } from '#server/service/work-metrics';

vi.mock('#server/repository/work-metrics', () => ({
  refreshWorkHourlyMetrics: vi.fn<typeof refreshWorkHourlyMetrics>(),
}));

beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.unstubAllGlobals());

describe('每小时作品阅读指标任务', () => {
  test('按上一整点小时汇总指标并返回该整点时间', async () => {
    const statHour = await runHourlyWorkMetrics(new Date('2026-12-01T13:05:12+08:00'));
    expect(statHour).toEqual(new Date('2026-12-01T12:00:00+08:00'));
    expect(refreshWorkHourlyMetrics).toHaveBeenCalledExactlyOnceWith(
      new Date('2026-12-01T12:00:00+08:00'),
    );
  });

  test('refreshWorkHourlyMetrics 在同一事务内删除旧行并按整小时边界汇总写入', async () => {
    const actual = await vi.importActual<typeof WorkMetricsRepo>('#server/repository/work-metrics');
    const executeRaw = vi
      .fn<(strings: TemplateStringsArray, ...values: Array<unknown>) => Promise<number>>()
      .mockResolvedValue(1);
    const transaction = vi.fn<
      (fn: (tx: { $executeRaw: typeof executeRaw }) => Promise<void>) => Promise<void>
    >(async (fn) => fn({ $executeRaw: executeRaw }));
    vi.stubGlobal('useDB', () => ({ $transaction: transaction }));

    const statHour = new Date('2026-12-01T12:00:00+08:00');
    await actual.refreshWorkHourlyMetrics(statHour);

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(executeRaw).toHaveBeenCalledTimes(2);
    const deleteCall = executeRaw.mock.calls[0];
    const insertCall = executeRaw.mock.calls[1];
    expect(deleteCall?.[0].join('')).toContain('DELETE FROM "WorkHourlyMetric"');
    expect(deleteCall?.slice(1)).toEqual([statHour]);
    expect(insertCall?.[0].join('')).toContain('INSERT INTO "WorkHourlyMetric"');
    expect(insertCall?.[0].join('')).toContain('FROM "AnalyticsEvent"');
    expect(insertCall?.slice(1)).toEqual([
      statHour,
      statHour,
      new Date('2026-12-01T13:00:00+08:00'),
    ]);
  });
});
