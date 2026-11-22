import { AnalyticsEventRequest } from '#shared/dto/web/analyticsEvent';
import { recordAnalyticsEvent } from '~/server/service/analyticsEvent';

export default defineWrappedResponseHandler(async (event) => {
  const receivedAt = new Date();
  const analyticsEvent = AnalyticsEventRequest.parse(await readBody(event));
  await recordAnalyticsEvent(analyticsEvent, receivedAt);
  return null;
});
