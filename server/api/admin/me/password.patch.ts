import { updatePassword } from '~/server/service/user';
import { requireSessionUser } from '~/server/utils/session';
import { UpdatePasswordReq } from '~/shared/dto/admin/user';

export default defineWrappedResponseHandler(async (event) => {
  const user = await requireSessionUser(event);
  const data = UpdatePasswordReq.parse(await readBody(event));

  const newPassword = await updatePassword(user.id, data.newPassword);

  return {
    newPassword,
  };
});
