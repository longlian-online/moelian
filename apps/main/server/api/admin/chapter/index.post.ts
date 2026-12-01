import { uuidv7 } from 'uuidv7';

import { create } from '#server/service/chapter';
import { ChapterCreateReq } from '#shared/dto/admin/chapter';

export default defineWrappedResponseHandler(async (event) => {
  const data = ChapterCreateReq.parse(await readBody(event));

  const work = await create({
    title: data.title,
    work_id: data.workId,
    content_type: data.contentType,
    biz_no: uuidv7(),
  });
  return {
    id: work.id,
    biz_no: work.biz_no,
  };
});
