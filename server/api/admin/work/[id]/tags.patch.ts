import { WorkUpdateTagsReq } from '#shared/dto/admin/work';
import { updateWorkTags } from '~/server/service/work';
import { getId } from '~/server/utils/handler';

export default defineWrappedResponseHandler(async (event) => {
  const workId = getId(event);

  const { tag_ids } = WorkUpdateTagsReq.parse(await readBody(event));

  await updateWorkTags(workId, tag_ids);
});
