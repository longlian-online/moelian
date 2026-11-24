import { createHmac, timingSafeEqual } from 'node:crypto';
import type { ReaderSessionData } from '~/server/types/reader-session';
import { consumeLoginCode } from '~/server/repository/email-verification';
import { REGISTER_CODE_INVALID } from '~/server/types/business_exception';
import type { EmailLoginReq } from '#shared/dto/web/email-login';
import type { EmailCodeRateLimitConfig } from '~/server/service/email-code-rate-limit';
import { consumeEmailCode } from '~/server/service/email-code-rate-limit';

export async function loginByEmailCode(input: EmailLoginReq, secret: string, _cosBaseUrl: string, rateLimit?: EmailCodeRateLimitConfig): Promise<ReaderSessionData> {
  if (!secret || secret.length < 32) throw new Error('邮箱验证码服务尚未配置');
  const expected = createHmac('sha256', secret).update(`login:${input.email}:${input.code}`).digest();
  const result = await consumeLoginCode({
    email: input.email,
    now: new Date(),
    verifyHash: (storedHash) => {
      if (!/^[a-f\d]{64}$/.test(storedHash)) return false;
      return timingSafeEqual(expected, Buffer.from(storedHash, 'hex'));
    },
  });
  if (result.kind === 'invalid') throw new REGISTER_CODE_INVALID();
  if (rateLimit) await consumeEmailCode('login', input.email, rateLimit);
  return {
    id: result.user.id,
    username: result.user.username,
    accountType: 'reader',
    sessionVersion: result.user.session_version,
  };
}
