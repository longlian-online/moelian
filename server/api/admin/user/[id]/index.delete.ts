import { deleteUser } from '#server/service/user';

export default defineWrappedResponseHandler(async (event) => {
  const id = getId(event);

  await deleteUser(id);
});
