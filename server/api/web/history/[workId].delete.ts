import { HistoryWorkParams } from '#shared/dto/web/history';
import { remove, requireHistoryReader } from '~/server/service/history';

export default defineWrappedResponseHandler(async (event) => {
  const readerId = await requireHistoryReader(event);
  const { workId } = HistoryWorkParams.parse(getRouterParams(event));
  return remove(readerId, workId);
});
