import { createError } from 'h3';
import { findEnabledReaderById } from '~/server/repository/reader';
import type { ReaderSessionRes } from '#shared/dto/session';

export default defineWrappedResponseHandler(async (event): Promise<ReaderSessionRes> => {
  const { user } = await requireUserSession(event);
  if (user.accountType !== 'reader' || !Number.isSafeInteger(user.id) || user.id <= 0) {
    throw createError({ statusCode: 401, message: '请先登录读者账号' });
  }
  const reader = await findEnabledReaderById(user.id);
  if (!reader) throw createError({ statusCode: 401, message: '读者会话已失效' });
  return { id: reader.id, username: reader.username, accountType: 'reader' };
});
