import { requireAnalyticsAdmin } from '~/server/utils/analytics-auth';
import {
	AnalyticsQuery,
	AnalyticsWorkParams,
} from '#shared/dto/admin/analytics';
import { getAnalyticsWork } from '~/server/service/analytics';
export default defineWrappedResponseHandler(async (event) => {
	await requireAnalyticsAdmin(event);
	const { id } = AnalyticsWorkParams.parse(getRouterParams(event));
	return getAnalyticsWork(AnalyticsQuery.parse(getQuery(event)), id);
});
