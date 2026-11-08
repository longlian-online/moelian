import { WorkVisitRequest } from '#shared/dto/web/workVisit';
import { recordWorkVisit } from '~/server/service/workVisit';

export default defineWrappedResponseHandler(async (event) => {
	const receivedAt = new Date();
	const visit = WorkVisitRequest.parse(await readBody(event));
	await recordWorkVisit(visit, receivedAt);
	return null;
});
