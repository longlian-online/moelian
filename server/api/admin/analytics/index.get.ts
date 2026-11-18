import { requireAnalyticsAdmin } from '~/server/utils/analytics-auth';
import { AnalyticsQuery } from '#shared/dto/admin/analytics';
import { getAnalyticsDashboard } from '~/server/service/analytics';
export default defineWrappedResponseHandler(async (event) => {
	await requireAnalyticsAdmin(event);
	return getAnalyticsDashboard(AnalyticsQuery.parse(getQuery(event)));
});
