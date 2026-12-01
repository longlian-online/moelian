import { getResourceURL } from '#server/service/resource';
import { searchRecommendationsForWeb } from '#server/service/work-search';
import type { WorkSuggestRes } from '#shared/dto/web/work';
import { ResourceType } from '~~/generated/prisma/client';

export default defineWrappedResponseHandler(async (event): Promise<WorkSuggestRes> => {
  const list = await searchRecommendationsForWeb();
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
