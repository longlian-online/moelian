import { HistoryListReq } from '#shared/dto/web/history';
import { list, requireHistoryReader } from '~/server/service/history';

export default defineWrappedResponseHandler(async (event) => {
  const readerId = await requireHistoryReader(event);
  const input = HistoryListReq.parse(getQuery(event));
  return list(readerId, input, useRuntimeConfig(event).storage.cos.url);
});
