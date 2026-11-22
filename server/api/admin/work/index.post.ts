import { uuidv7 } from 'uuidv7';

import { create } from '~/server/service/work';
import { requireSessionUser } from '~/server/utils/session';
import { WorkCreateReq } from '~/shared/dto/admin/work';
import type { WorkCreateRes } from '~/shared/dto/admin/work';
import { SerialStatus, Status } from '~~/generated/prisma/client';

export default defineWrappedResponseHandler(async (event): Promise<WorkCreateRes> => {
  const user = await requireSessionUser(event);
  const data = WorkCreateReq.parse(await readBody(event));

  const work = await create({
    biz_no: uuidv7(),
    title: data.title,
    type_id: data.typeId ?? null,
    content_type: data.contentType,
    author: data.author,
    group: data.group,
    description: data.description,
    length_type: data.lengthType,
    status: Status.Disable,
    serial_status: SerialStatus.Serializing,
    creator_id: user.id,
  });

  return {
    id: work.id,
    bizNo: work.biz_no,
  };
});
