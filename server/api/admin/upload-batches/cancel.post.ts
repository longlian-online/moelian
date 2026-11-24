import { cancelUploadBatch } from '#server/service/upload';
import { UploadBatchCancelReq } from '#shared/dto/admin/upload';

export default defineWrappedResponseHandler(async (event) => {
  const user = await requireUploadAdmin(event);
  const data = UploadBatchCancelReq.parse(await readBody(event));
  return cancelUploadBatch(data.workId, data.requestId, user.id);
});
