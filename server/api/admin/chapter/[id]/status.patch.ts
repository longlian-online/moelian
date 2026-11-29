import { updateStatus } from '#server/service/chapter';
import { ChapterStatusPatchReq } from '#shared/dto/admin/chapter';

export default defineWrappedResponseHandler(async (event) => {
  const id = getId(event);
  const data = ChapterStatusPatchReq.parse(await readBody(event));

  await updateStatus(id, data.status);
});
