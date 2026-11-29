import { getAnalyticsWorkChapters } from '#server/service/analytics';
import { AnalyticsChaptersQuery, AnalyticsWorkParams } from '#shared/dto/admin/analytics';

export default defineWrappedResponseHandler(async (event) => {
  await requireUserSession(event);
  const { id } = AnalyticsWorkParams.parse(getRouterParams(event));
  return getAnalyticsWorkChapters(AnalyticsChaptersQuery.parse(getQuery(event)), id);
});
