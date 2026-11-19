import { HistoryViewReq } from '#shared/dto/web/history';
import { recordView, requireHistoryReader } from '~/server/service/history';

export default defineWrappedResponseHandler(async (event) => {
  const readerId = await requireHistoryReader(event);
  const { workId } = HistoryViewReq.parse(await readBody(event));
  return recordView(readerId, workId);
});
