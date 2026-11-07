import { UploadBatchCreateReq } from '#shared/dto/admin/upload';
import { createUploadBatch } from '~/server/service/upload';
import { requireUploadAdmin } from '~/server/utils/upload-auth';
export default defineWrappedResponseHandler(async (event) => {
	const user = await requireUploadAdmin(event);
	return createUploadBatch(
		UploadBatchCreateReq.parse(await readBody(event)),
		user.id,
	);
});
