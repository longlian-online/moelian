import type { WorkVisitRequest } from '#shared/dto/web/workVisit';
import {
	deleteWorkVisitReceiptsBefore,
	insertWorkVisit,
} from '~/server/repository/workVisit';

const beijingDate = new Intl.DateTimeFormat('sv-SE', {
	timeZone: 'Asia/Shanghai',
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
});

export async function recordWorkVisit(
	visit: WorkVisitRequest,
	receivedAt = new Date(),
) {
	await insertWorkVisit(visit, beijingDate.format(receivedAt));
}

const receiptRetentionMs = 7 * 24 * 60 * 60 * 1000;

export async function cleanupWorkVisitReceipts(now = new Date()) {
	return deleteWorkVisitReceiptsBefore(
		new Date(now.getTime() - receiptRetentionMs),
	);
}
