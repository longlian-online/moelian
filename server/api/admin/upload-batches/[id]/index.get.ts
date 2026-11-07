import { UploadIdentifier } from '#shared/dto/admin/upload';
import { getUploadBatch } from '~/server/service/upload';
import { requireUploadAdmin } from '~/server/utils/upload-auth';
export default defineWrappedResponseHandler(async (event) => {
	const user = await requireUploadAdmin(event);
	return getUploadBatch(
		UploadIdentifier.parse(getRouterParam(event, 'id')),
		user.id,
	);
});
