import { FavoriteWorkParams } from '#shared/dto/web/favorites';
import { status, requireFavoriteReader } from '~/server/service/favorites';

export default defineWrappedResponseHandler(async (event) => {
  const readerId = await requireFavoriteReader(event);
  const { workId } = FavoriteWorkParams.parse(getRouterParams(event));
  return status(readerId, workId);
});
