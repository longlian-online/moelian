import { createError, type H3Event } from 'h3';
import { findEnabledReaderById } from '~/server/repository/reader';
import type { ReaderSessionData } from '~/server/types/reader-session';

export async function establishReaderSession(event: H3Event, data: ReaderSessionData) {
  const { sessionVersion, ...user } = data;
  await replaceUserSession(event, { user, secure: { readerSessionVersion: sessionVersion } });
  return user;
}

export async function requireCurrentReader(event: H3Event) {
  const { user, secure } = await requireUserSession(event);
  if (!user || user.accountType !== 'reader' || !Number.isSafeInteger(user.id) || user.id <= 0) {
    throw createError({ statusCode: 401, message: '请先登录读者账号' });
  }
  const reader = await findEnabledReaderById(user.id);
  // 旧 Cookie 没有版本时按 0 处理；账号首次重置密码后便无法再使用旧 Cookie。
  const version = secure?.readerSessionVersion ?? 0;
  if (!reader || !Number.isSafeInteger(version) || version !== reader.session_version) {
    throw createError({ statusCode: 401, message: '读者会话已失效，请重新登录' });
  }
  return reader;
}
