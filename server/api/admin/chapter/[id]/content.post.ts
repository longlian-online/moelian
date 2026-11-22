import { UploadContentReq } from '#shared/dto/admin/chapter';
import { uploadContent } from '~/server/service/chapter';
import { requireSessionUser } from '~/server/utils/session';

export default defineWrappedResponseHandler(async (event) => {
  const user = await requireSessionUser(event);
  const id = getId(event);
  const data = UploadContentReq.parse(await readBody(event));
  await uploadContent(id, {
    total_page: data.totalPage ?? null,
    contentId: data.contentId,
    uploader_id: user.id,
  });
});
