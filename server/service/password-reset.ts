import bcrypt from 'bcrypt';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { ResetPasswordReq, type VerifyResetEmailReq } from '#shared/dto/web/password-reset';
import { consumeResetCode } from '~/server/repository/email-verification';
import { findEnabledReaderById, replaceReaderPassword } from '~/server/repository/reader';
import { REGISTER_CODE_INVALID, RESET_CREDENTIAL_INVALID, LOGIN_SERVICE_UNAVAILABLE } from '~/server/types/business_exception';
import { consumeEmailCode, type EmailCodeRateLimitConfig } from './email-code-rate-limit';
import { acquireResetCredential, finishResetCredential, issueResetCredential, resetCredentialTtl } from './password-reset-credential';
import { clearReaderPasswordLimit } from './reader-password-rate-limit';

export async function verifyResetEmail(input: VerifyResetEmailReq, secret: string, config: EmailCodeRateLimitConfig) {
  if (!secret || secret.length < 32) throw new LOGIN_SERVICE_UNAVAILABLE();
  const expected = createHmac('sha256', secret).update(`reset:${input.email}:${input.code}`).digest();
  const result = await consumeResetCode({
    email: input.email, now: new Date(),
    verifyHash: stored => /^[a-f\d]{64}$/.test(stored) && timingSafeEqual(expected, Buffer.from(stored, 'hex')),
  });
  if (result.kind === 'invalid') throw new REGISTER_CODE_INVALID();
  await consumeEmailCode('reset', input.email, config);
  const credential = await issueResetCredential(input.email, result.user, config.redisUrl);
  return { credential, expiresIn: resetCredentialTtl };
}

export async function resetReaderPassword(raw: ResetPasswordReq, redisUrl: string): Promise<number> {
  const input = ResetPasswordReq.parse(raw);
  const lease = await acquireResetCredential(input.email, input.credential, redisUrl)
    .catch(() => { throw new LOGIN_SERVICE_UNAVAILABLE(); });
  if (!lease) throw new RESET_CREDENTIAL_INVALID();
  let changed = false;
  try {
    const reader = await findEnabledReaderById(lease.readerId);
    if (!reader || reader.session_version !== lease.sessionVersion) throw new RESET_CREDENTIAL_INVALID();
    const passwordHash = await bcrypt.hash(input.password, 12);
    const updated = await replaceReaderPassword({ id: reader.id, email: input.email, sessionVersion: lease.sessionVersion, passwordHash });
    if (updated.count !== 1) throw new RESET_CREDENTIAL_INVALID();
    changed = true;
    await clearReaderPasswordLimit(reader.username, redisUrl).catch(() => {});
    return reader.id;
  } finally {
    // 数据库版本保证凭证一次有效；Redis 清理失败时也不能再修改已重置的账号。
    await finishResetCredential(input.credential, lease.owner, changed, redisUrl).catch(() => {});
  }
}
