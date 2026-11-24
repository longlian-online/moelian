import { requireCurrentReader } from '~/server/service/reader-session-state';
import type { ReaderSessionRes } from '#shared/dto/session';

export default defineWrappedResponseHandler(async (event): Promise<ReaderSessionRes> => {
  const reader = await requireCurrentReader(event);
  return { id: reader.id, username: reader.username, accountType: 'reader' };
});
