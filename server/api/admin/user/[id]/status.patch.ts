import { UpdateUserStatusReq } from '#shared/dto/admin/user';
import { updateUserStatus } from '~/server/service/user';
import { getId } from '~/server/utils/handler';

export default defineWrappedResponseHandler(async (event) => {
  const id = getId(event);

  const data = UpdateUserStatusReq.parse(await readBody(event));

  await updateUserStatus(id, data.status);
});
