import { getResourceURL } from '#server/service/resource';
import { suggestForWeb } from '#server/service/work-search';
import { WorkSuggestReq } from '#shared/dto/web/work';
import type { WorkSuggestRes } from '#shared/dto/web/work';
import { ResourceType } from '~~/generated/prisma/client';

export default defineWrappedResponseHandler(async (event): Promise<WorkSuggestRes> => {
  const { key } = WorkSuggestReq.parse(getQuery(event));
  const list = await suggestForWeb(key);
  const baseUrl = useRuntimeConfig(event).storage.cos.url;
  return list.map((item) => ({
    id: item.id,
    title: item.title,
    author: item.author,
    group: item.group,
    coverUrl: getResourceURL(item.Cover, baseUrl, ResourceType.Cover),
    type: item.content_type,
  }));
});
