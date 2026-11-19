import { createHmac, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcrypt';
import { Prisma } from '~/server/lib/prisma';
import type { ReaderSessionRes } from '#shared/dto/session';
import { RegisterReq, type VerifyRegisterEmailReq } from '#shared/dto/web/register';
import { consumeRegisterCode } from '~/server/repository/email-verification';
import { createReader } from '~/server/repository/reader';
import { REGISTER_ACCOUNT_TAKEN, REGISTER_CODE_INVALID } from '~/server/types/business_exception';
import { consumeEmailCode, type EmailCodeRateLimitConfig } from './email-code-rate-limit';
import { issueRegistrationCredential, acquireRegistrationCredential, finishRegistrationCredential, registrationCredentialTtl } from './registration-credential';

export async function verifyRegistrationEmail(input: VerifyRegisterEmailReq, secret: string, config: EmailCodeRateLimitConfig) {
  if (!secret || secret.length < 32) throw new Error('邮箱验证码服务尚未配置');
  const expected = createHmac('sha256', secret).update(`register:${input.email}:${input.code}`).digest();
  const valid = await consumeRegisterCode({
    email: input.email, now: new Date(),
    verifyHash: stored => /^[a-f\d]{64}$/.test(stored) && timingSafeEqual(expected, Buffer.from(stored, 'hex')),
  });
  if (!valid) throw new REGISTER_CODE_INVALID();
  await consumeEmailCode('register', input.email, config);
  // PG 消费后 Redis 不可用时不签发凭证，需重新获取验证码（fail closed）。
  const credential = await issueRegistrationCredential(input.email, config.redisUrl);
  return { credential, expiresIn: registrationCredentialTtl };
}

export async function registerUser(raw: RegisterReq, redisUrl: string): Promise<ReaderSessionRes> {
  const input = RegisterReq.parse(raw);
  // 先哈希再取锁，避免慢哈希占用锁。锁与凭证同时到期，不会在凭证有效期内被其他请求抢占。
  const passwordHash = await bcrypt.hash(input.password, 12);
  const owner = await acquireRegistrationCredential(input.email, input.credential, redisUrl);
  if (!owner) throw new REGISTER_CODE_INVALID();
  let created = false;
  try {
    const user = await createReader({ email: input.email, username: input.username, passwordHash });
    created = true;
    return { ...user, accountType: 'reader' };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new REGISTER_ACCOUNT_TAKEN();
    throw error;
  } finally {
    // 成功才删除凭证；失败仅释放自己的锁，重名可重试。PG 已提交但 Redis 清理失败时，
    // 不误报注册失败；残留凭证仍受 email 唯一约束保护，最终按原 TTL 过期。
    await finishRegistrationCredential(input.credential, owner, created, redisUrl).catch(() => {});
  }
}
