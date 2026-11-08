import type { AnalyticsEventRequest } from '#shared/dto/web/workVisit';
import {
	insertCustomEvent,
	insertWorkVisit,
} from '~/server/repository/workVisit';

export async function recordAnalyticsEvent(
	event: AnalyticsEventRequest,
	receivedAt = new Date(),
) {
	if (event.kind === 'custom') {
		await insertCustomEvent(event, receivedAt);
		return;
	}
	await insertWorkVisit(event, receivedAt);
}
