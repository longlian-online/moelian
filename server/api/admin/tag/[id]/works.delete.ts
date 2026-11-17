import { TagUnbindWorksReq } from '#shared/dto/admin/tag';
import { unbindWorks } from '~/server/service/tag';
import { getId } from '~/server/utils/handler';

export default defineWrappedResponseHandler(async (event) => {
	const tagId = getId(event);

	const body = await readBody(event);
	const { work_ids } = TagUnbindWorksReq.parse(body);

	return unbindWorks(tagId, work_ids);
});