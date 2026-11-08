import { AnalyticsEventRequest } from '#shared/dto/web/workVisit';
import { recordAnalyticsEvent } from '~/server/service/workVisit';

export default defineWrappedResponseHandler(async (event) => {
	const receivedAt = new Date();
	const analyticsEvent = AnalyticsEventRequest.parse(await readBody(event));
	await recordAnalyticsEvent(analyticsEvent, receivedAt);
	return null;
});
