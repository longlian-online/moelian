import { createUploadBatch } from '#server/service/upload';
import { UploadBatchCreateReq } from '#shared/dto/admin/upload';

export default defineWrappedResponseHandler(async (event) => {
  const user = await requireUploadAdmin(event);
  return createUploadBatch(UploadBatchCreateReq.parse(await readBody(event)), user.id);
});
