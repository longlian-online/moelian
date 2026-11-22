import { map, pick } from 'radash';

import { ResourceType } from '~/server/lib/prisma';
import { workVisitCounts } from '~/server/service/analytics';
import { getResourceURL } from '~/server/service/resource';
import { listForAdmin } from '~/server/service/work';
import type { WorkAdminListItem, WorkAdminListRes } from '~/shared/dto/admin/work';
import { WorkAdminListReq } from '~/shared/dto/admin/work';

export default defineWrappedResponseHandler(async (event): Promise<WorkAdminListRes> => {
  await requireUserSession(event);
  const query = getQuery(event);
  const data = WorkAdminListReq.parse(query);
  const { list, total } = await listForAdmin({
    equals: {
      id: data.id,
      content_type: data.contentType,
      length_type: data.lengthType,
      status: data.status,
      type_id: data.typeId,
      serial_status: data.serialStatus,
    },
    like: {
      author: data.author,
      title: data.title,
    },
    tags: data.tags,
    // 只传 tagId 时用于「绑定」列排序，bound 决定是否过滤
    tagBinding:
      data.boundToTagId !== undefined
        ? { tagId: data.boundToTagId, bound: data.boundToTag }
        : undefined,
    sort: data.sortBy && data.sortOrder ? { key: data.sortBy, order: data.sortOrder } : undefined,
    pagination: {
      page: data.page,
      limit: data.limit,
    },
  });

  const visits = await workVisitCounts(list.map((item) => item.id));
  const baseUrl = useRuntimeConfig(event).storage.cos.url;
  return {
    total: total,
    list: await map(list, async (item): Promise<WorkAdminListItem> => {
      const tags = item.workTags
        .map((workTag) => workTag.tag?.content)
        .filter((content) => content !== undefined);
      return {
        ...pick(item, [
          'id',
          'created_at',
          'author',
          'content_type',
          'length_type',
          'serial_status',
          'title',
          'status',
          'description',
          'biz_no',
        ]),
        group: item.group,
        viewCount: visits.get(item.id)?.viewCount ?? 0,
        chapterViewCount: visits.get(item.id)?.chapterViewCount ?? 0,
        cover: getResourceURL(item.Cover, baseUrl, ResourceType.Cover),
        tags: tags,
      };
    }),
  };
});
