import { expect, test, vi } from 'vitest';

import { createSiteStayTimer } from '~/utils/siteStayAnalytics';

test('按区间记录前台停留，切到后台后暂停并避免重复结算', () => {
  let now = 0;
  const report = vi.fn<(durationMs: number) => void>();
  const timer = createSiteStayTimer(report, () => now);

  timer.recordActivity();
  now = 30_000;
  timer.checkpoint();
  now = 35_000;
  timer.pause();
  timer.pause();
  now = 65_000;
  timer.checkpoint();
  timer.recordActivity();
  now = 70_000;
  timer.pause();

  expect(report.mock.calls).toEqual([[30_000], [5_000], [5_000]]);
});

test('没有交互不计时，闲置后即使延迟结算也只计到闲置阈值', () => {
  let now = 0;
  const report = vi.fn<(durationMs: number) => void>();
  const timer = createSiteStayTimer(report, () => now);

  now = 60_000;
  timer.checkpoint();
  expect(report).not.toHaveBeenCalled();

  timer.recordActivity();
  now = 150_000;
  timer.recordActivity();
  now = 300_000;
  timer.checkpoint();
  now = 360_000;
  timer.checkpoint();
  timer.recordActivity();
  now = 365_000;
  timer.pause();

  expect(report.mock.calls).toEqual([[210_000], [5_000]]);
});
