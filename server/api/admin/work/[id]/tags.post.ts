import { WorkAppendTagsReq } from '#shared/dto/admin/work';
import { updateWorkTags } from '~/server/service/work';
import { getId } from '~/server/utils/handler';
import { requireUploadAdmin } from '~/server/utils/upload-auth';

export default defineWrappedResponseHandler(async (event) => {
	await requireUploadAdmin(event);
	const workId = getId(event);
	const { tag_ids } = WorkAppendTagsReq.parse(await readBody(event));
	const tagIds = [...new Set(tag_ids)];
	const result = await updateWorkTags(workId, tagIds, 'append');
	return { workId, tagIds, added: result?.count ?? 0 };
});
