import { getResourceURL } from '#server/service/resource';
import { popularWorksForWeb } from '#server/service/work-search';
import { PopularWorksReq } from '#shared/dto/web/work';
import type { WorkListRes } from '#shared/dto/web/work';
import { ResourceType } from '~~/generated/prisma/client';

export default defineWrappedResponseHandler(async (event): Promise<WorkListRes> => {
  const data = PopularWorksReq.parse(getQuery(event));
  const list = await popularWorksForWeb({
    type: data.type,
    excludeId: data.excludeId,
    limit: data.limit,
  });
  const baseUrl = useRuntimeConfig(event).storage.cos.url;

  return {
    total: list.length,
    list: list.map((item) => ({
      id: item.id,
      title: item.title,
      coverUrl: getResourceURL(item.Cover, baseUrl, ResourceType.Cover),
      author: item.author,
      group: item.group,
      lengthType: item.length_type,
      serialType: item.serial_status,
      lastNo: item.lastNo,
      description: item.description,
      chapterUpdatedAt: item.chapterUpdatedAt,
      tags: item.workTags.map((workTag) => workTag.tag.content),
      type: item.content_type,
    })),
  };
});
