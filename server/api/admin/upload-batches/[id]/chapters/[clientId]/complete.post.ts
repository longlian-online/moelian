import { UploadIdentifier } from '#shared/dto/admin/upload';
import { completeUploadChapter } from '~/server/service/upload';
import { requireUploadAdmin } from '~/server/utils/upload-auth';

export default defineWrappedResponseHandler(async (event) => {
  const user = await requireUploadAdmin(event);
  const id = UploadIdentifier.parse(getRouterParam(event, 'id'));
  const clientId = UploadIdentifier.parse(getRouterParam(event, 'clientId'));
  return completeUploadChapter(id, clientId, user.id);
});
