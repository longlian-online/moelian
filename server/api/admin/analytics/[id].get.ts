import { getAnalyticsWork } from '#server/service/analytics';
import { AnalyticsQuery, AnalyticsWorkParams } from '#shared/dto/admin/analytics';

export default defineWrappedResponseHandler(async (event) => {
  await requireUserSession(event);
  const { id } = AnalyticsWorkParams.parse(getRouterParams(event));
  return getAnalyticsWork(AnalyticsQuery.parse(getQuery(event)), id);
});
