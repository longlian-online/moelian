import { z } from 'zod';
import { UploadIdentifier } from '#shared/dto/admin/upload';
import { getUploadBatch } from '~/server/service/upload';
import { requireUploadAdmin } from '~/server/utils/upload-auth';

// chapter 可选：上传中刷新签名时只取当前章节，避免列出并签名整个批次。
const Query = z.object({ chapter: UploadIdentifier.optional() });

export default defineWrappedResponseHandler(async (event) => {
	const user = await requireUploadAdmin(event);
	const { chapter } = Query.parse(getQuery(event));
	return getUploadBatch(
		UploadIdentifier.parse(getRouterParam(event, 'id')),
		user.id,
		chapter,
	);
});
