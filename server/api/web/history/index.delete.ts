import { clear, requireHistoryReader } from '~/server/service/history';

export default defineWrappedResponseHandler(async (event) => {
  const readerId = await requireHistoryReader(event);
  return clear(readerId);
});
