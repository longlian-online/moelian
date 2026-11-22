import { WorkDetailParams } from '#shared/dto/web/work';
import type { WorkDetailRes } from '#shared/dto/web/work';
import { ResourceType } from '_db';
import { getResourceURL } from '~/server/service/resource';
import { detailForWeb } from '~/server/service/work';

export default defineWrappedResponseHandler(async (event): Promise<WorkDetailRes> => {
  const { id } = WorkDetailParams.parse(getRouterParams(event));
  const { work, lastChapter, chapters } = await detailForWeb(id);

  const baseUrl = useRuntimeConfig(event).storage.cos.url;
  const tags = work.workTags
    .map((workTag) => workTag.tag?.content)
    .filter((content) => content !== undefined);
  return {
    author: work.author,
    group: work.group,
    chapterList: chapters.map((item) => ({
      id: item.id,
      title: item.title,
      no: item.no,
    })),
    chapterUpdatedAt: lastChapter?.created_at ?? null,
    coverUrl: getResourceURL(work.Cover, baseUrl, ResourceType.Cover),
    description: work.description,
    id: work.id,
    lastNo: lastChapter?.no ?? null,
    lastChapterName: lastChapter?.title ?? null,
    lengthType: work.length_type,
    serialType: work.serial_status,
    title: work.title,
    tags: tags,
  };
});
