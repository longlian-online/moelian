import { TagSyncWorksReq } from '#shared/dto/admin/tag';
import { syncWorks } from '~/server/service/tag';
import { getId } from '~/server/utils/handler';

export default defineWrappedResponseHandler(async (event) => {
  const tagId = getId(event);

  const body = await readBody(event);
  const { bindings } = TagSyncWorksReq.parse(body);

  return syncWorks(tagId, bindings);
});
