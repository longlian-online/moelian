import { FavoriteListReq } from '#shared/dto/web/favorites';
import { list, requireFavoriteReader } from '~/server/service/favorites';
export default defineWrappedResponseHandler(async (event) => {
  const readerId = await requireFavoriteReader(event);
  const input = FavoriteListReq.parse(getQuery(event));
  return list(readerId, input, useRuntimeConfig(event).storage.cos.url);
});
