import { FavoriteWorkParams } from '#shared/dto/web/favorites';
import { add, requireFavoriteReader } from '~/server/service/favorites';

export default defineWrappedResponseHandler(async (event) => {
  const readerId = await requireFavoriteReader(event);
  const { workId } = FavoriteWorkParams.parse(getRouterParams(event));
  return add(readerId, workId);
});
