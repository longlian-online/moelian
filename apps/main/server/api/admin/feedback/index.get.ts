import { getFeedbackList } from '#server/service/feedback';
import { FeedbackListQuery } from '#shared/dto/feedback';

export default defineWrappedResponseHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'private, no-store');
  await requireUserSession(event);
  return getFeedbackList(FeedbackListQuery.parse(getQuery(event)));
});
