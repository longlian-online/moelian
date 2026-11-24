import bcrypt from 'bcrypt';
import * as dao from '~/server/repository/reader';
import { USERNAME_OR_PASSWORD_ERROR, USER_DISABLE } from '~/server/types/business_exception';
import { ReaderPasswordLoginReq } from '#shared/dto/session';
import type { ReaderSessionData } from '~/server/types/reader-session';

import { checkReaderPasswordLimit, recordReaderPasswordFailure, clearReaderPasswordFailures, type ReaderPasswordRateLimitConfig } from './reader-password-rate-limit';

export async function loginReader(input: ReaderPasswordLoginReq, config: ReaderPasswordRateLimitConfig): Promise<ReaderSessionData> {
  input = ReaderPasswordLoginReq.parse(input);
  const version = await checkReaderPasswordLimit(input.username, config);
  const reader = await dao.findReaderByUsername(input.username);
  if (!reader || !await bcrypt.compare(input.password, reader.password)) {
    await recordReaderPasswordFailure(input.username, config);
    throw new USERNAME_OR_PASSWORD_ERROR();
  }
  if (reader.deleted_at || reader.status !== 'Enable') throw new USER_DISABLE();
  const updated = await dao.recordReaderLogin(reader.id, new Date(), reader.session_version);
  if (updated.count !== 1) throw new USER_DISABLE();
  await clearReaderPasswordFailures(input.username, version, config);
  return { id: reader.id, username: reader.username, accountType: 'reader', sessionVersion: reader.session_version };
}
