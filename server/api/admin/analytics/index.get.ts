import { AnalyticsQuery } from '#shared/dto/admin/analytics';
import { getAnalyticsDashboard } from '~/server/service/analytics';

export default defineWrappedResponseHandler(async (event) => {
  await requireUserSession(event);
  return getAnalyticsDashboard(AnalyticsQuery.parse(getQuery(event)));
});
