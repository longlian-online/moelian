import { TagUpdateReq } from '#shared/dto/admin/tag';
import { updateById } from '~/server/service/tag';
import { getId } from '~/server/utils/handler';

export default defineWrappedResponseHandler(async (event) => {
  const tagId = getId(event);
  const body: unknown = await readBody(event);
  const rawBody = typeof body === 'object' && body !== null ? body : {};
  const validateBody = TagUpdateReq.parse({ ...rawBody, id: tagId });
  await updateById(tagId, {
    content: validateBody.content,
    cover_id: validateBody.cover_id,
  });
});
