import { getAnalyticsWorks } from '#server/service/analytics';
import { AnalyticsWorksQuery } from '#shared/dto/admin/analytics';

export default defineWrappedResponseHandler(async (event) => {
  await requireUserSession(event);
  return getAnalyticsWorks(AnalyticsWorksQuery.parse(getQuery(event)));
});
