import { expect, test, vi } from 'vitest';
import { createSiteStayTimer } from '~/utils/siteStayAnalytics';

test('按区间记录前台停留，切到后台后暂停并避免重复结算', () => {
	let now = 0;
	const report = vi.fn();
	const timer = createSiteStayTimer(report, () => now);

	timer.resume();
	now = 30_000;
	timer.checkpoint();
	now = 35_000;
	timer.pause();
	timer.pause();
	now = 65_000;
	timer.checkpoint();
	timer.resume();
	now = 70_000;
	timer.pause();

	expect(report.mock.calls).toEqual([[30_000], [5_000], [5_000]]);
});
