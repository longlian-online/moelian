import { TagBindWorksReq } from '#shared/dto/admin/tag';
import { bindWorks } from '~/server/service/tag';
import { getId } from '~/server/utils/handler';

export default defineWrappedResponseHandler(async (event) => {
	const tagId = getId(event);

	const body = await readBody(event);
	const { work_ids } = TagBindWorksReq.parse(body);

	return bindWorks(tagId, work_ids);
});