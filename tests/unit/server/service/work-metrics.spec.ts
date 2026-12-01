import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type * as WorkMetricsRepo from '#server/repository/work-metrics';
import { refreshWorkDailyMetrics } from '#server/repository/work-metrics';
import { runDailyWorkMetrics } from '#server/service/work-metrics';

vi.mock('#server/repository/work-metrics', () => ({
  refreshWorkDailyMetrics: vi.fn<typeof refreshWorkDailyMetrics>(),
}));

beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.unstubAllGlobals());

describe('每日作品阅读指标任务', () => {
  test('北京时间 05:05 汇总昨天一整天并返回日期', async () => {
    await expect(runDailyWorkMetrics(new Date('2026-12-01T05:05:00+08:00'))).resolves.toBe(
      '2026-11-30',
    );
    expect(refreshWorkDailyMetrics).toHaveBeenCalledExactlyOnceWith('2026-11-30');
  });

  test('UTC 21:05 对应北京时间 05:05，不受进程时区影响', async () => {
    await expect(runDailyWorkMetrics(new Date('2026-11-30T21:05:00Z'))).resolves.toBe('2026-11-30');
    expect(refreshWorkDailyMetrics).toHaveBeenCalledExactlyOnceWith('2026-11-30');
  });

  test('非北京时间 05:xx 时直接跳过，不触发数据库写入', async () => {
    await expect(runDailyWorkMetrics(new Date('2026-12-01T04:05:00+08:00'))).resolves.toBeNull();
    await expect(runDailyWorkMetrics(new Date('2026-12-01T06:05:00+08:00'))).resolves.toBeNull();
    expect(refreshWorkDailyMetrics).not.toHaveBeenCalled();
  });

  test('refreshWorkDailyMetrics 在同一事务内删除旧行并按北京时间自然日边界汇总写入', async () => {
    const actual = await vi.importActual<typeof WorkMetricsRepo>('#server/repository/work-metrics');
    const executeRaw = vi
      .fn<(strings: TemplateStringsArray, ...values: Array<unknown>) => Promise<number>>()
      .mockResolvedValue(1);
    const transaction = vi.fn<
      (fn: (tx: { $executeRaw: typeof executeRaw }) => Promise<void>) => Promise<void>
    >(async (fn) => fn({ $executeRaw: executeRaw }));
    vi.stubGlobal('useDB', () => ({ $transaction: transaction }));

    await actual.refreshWorkDailyMetrics('2026-11-30');

    expect(transaction).toHaveBeenCalledTimes(1);
    expect(executeRaw).toHaveBeenCalledTimes(2);
    const deleteCall = executeRaw.mock.calls[0];
    const insertCall = executeRaw.mock.calls[1];
    expect(deleteCall?.[0].join('')).toContain('DELETE FROM "WorkDailyMetric"');
    expect(deleteCall?.slice(1)).toEqual(['2026-11-30']);
    expect(insertCall?.[0].join('')).toContain('INSERT INTO "WorkDailyMetric"');
    expect(insertCall?.[0].join('')).toContain('FROM "AnalyticsEvent"');
    expect(insertCall?.slice(1)).toEqual([
      '2026-11-30',
      new Date('2026-11-30T00:00:00+08:00'),
      new Date('2026-12-01T00:00:00+08:00'),
    ]);
  });
});
