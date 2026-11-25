import { syncWorks } from '#server/service/tag';
import { TagSyncWorksReq } from '#shared/dto/admin/tag';

export default defineWrappedResponseHandler(async (event) => {
  const tagId = getId(event);

  const { bindings } = TagSyncWorksReq.parse(await readBody(event));

  return syncWorks(tagId, bindings);
});
