import { expect, test, vi } from 'vitest';
import {
	cleanupWorkVisitReceipts,
	recordWorkVisit,
} from '~/server/service/workVisit';
import {
	deleteWorkVisitReceiptsBefore,
	insertWorkVisit,
} from '~/server/repository/workVisit';

vi.mock('~/server/repository/workVisit', () => ({
	insertWorkVisit: vi.fn(),
	deleteWorkVisitReceiptsBefore: vi.fn(),
}));

test('按北京时间跨午夜归档，并保留同一次访问的标识', async () => {
	const visit = {
		kind: 'chapter' as const,
		id: 8,
		visitId: 'b937666f-41fb-49ac-815a-acf0ef47c53f',
	};
	await recordWorkVisit(visit, new Date('2026-11-08T15:59:59Z'));
	await recordWorkVisit(visit, new Date('2026-11-08T16:00:00Z'));
	expect(insertWorkVisit).toHaveBeenNthCalledWith(1, visit, '2026-11-08');
	expect(insertWorkVisit).toHaveBeenNthCalledWith(2, visit, '2026-11-09');
});

test('每天清理时只淘汰超过七天的访问回执', async () => {
	await cleanupWorkVisitReceipts(new Date('2026-11-08T16:00:00Z'));
	expect(deleteWorkVisitReceiptsBefore).toHaveBeenCalledWith(
		new Date('2026-11-01T16:00:00Z'),
	);
});
