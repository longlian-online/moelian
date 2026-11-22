import { TagSyncWorksReq } from '#shared/dto/admin/tag';
import { syncWorks } from '~/server/service/tag';
import { getId } from '~/server/utils/handler';

export default defineWrappedResponseHandler(async (event) => {
  const tagId = getId(event);

  const { bindings } = TagSyncWorksReq.parse(await readBody(event));

  return syncWorks(tagId, bindings);
});
