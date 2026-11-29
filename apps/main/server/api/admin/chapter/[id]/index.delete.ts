import { deleteById } from '#server/service/chapter';

export default defineWrappedResponseHandler(async (event) => {
  const id = getId(event);

  await deleteById(id);
});
