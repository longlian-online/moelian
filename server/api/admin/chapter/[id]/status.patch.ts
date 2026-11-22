import { updateStatus } from '~/server/service/chapter';
import { getId } from '~/server/utils/handler';
import { ChapterStatusPatchReq } from '~/shared/dto/admin/chapter';

export default defineWrappedResponseHandler(async (event) => {
  const id = getId(event);
  const body = await readBody(event);
  const data = ChapterStatusPatchReq.parse(body);

  await updateStatus(id, data.status);
});
