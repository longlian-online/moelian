import { chapterUpdate } from '#server/service/chapter';
import { getId } from '#server/utils/handler';
import { ChapterUpdateReq } from '#shared/dto/admin/chapter';

export default defineWrappedResponseHandler(async (event) => {
  const id = getId(event);
  const data = ChapterUpdateReq.parse(await readBody(event));

  await chapterUpdate({ id, priority: data.priority, title: data.title });
});
