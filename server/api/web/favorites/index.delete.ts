import { clear, requireFavoriteReader } from '~/server/service/favorites';
export default defineWrappedResponseHandler(async (event) => clear(await requireFavoriteReader(event)));
