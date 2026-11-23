import { create } from '#server/service/tag';
import { TagSaveReq } from '#shared/dto/admin/tag';

export default defineWrappedResponseHandler(async (event) => {
  const validateBody = TagSaveReq.parse(await readBody(event));
  await create({
    content: validateBody.content,
    cover_id: validateBody.cover_id ?? null,
  });
});
