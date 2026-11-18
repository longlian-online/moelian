import { createHmac, timingSafeEqual } from 'node:crypto';
import bcrypt from 'bcrypt';
import { Prisma, ResourceType } from '~/server/lib/prisma';
import { getDefaultResourceURLByType } from '~/server/service/resource';
import { createUserWithCode } from '~/server/repository/email-verification';
import { REGISTER_ACCOUNT_TAKEN, REGISTER_CODE_INVALID } from '~/server/types/business_exception';
import type { RegisterReq } from '#shared/dto/web/register';

export async function registerUser(input: RegisterReq, secret: string, cosBaseUrl: string) {
  if (!secret || secret.length < 32) throw new Error('邮箱验证码服务尚未配置');
  const expected = createHmac('sha256', secret).update(`register:${input.email}:${input.code}`).digest();
  const passwordHash = await bcrypt.hash(input.password, 12);
  let result: Awaited<ReturnType<typeof createUserWithCode>>;
  try {
    result = await createUserWithCode({
      email: input.email, username: input.username, passwordHash,
      now: new Date(),
      verifyHash: (storedHash) => {
        if (!/^[a-f\d]{64}$/.test(storedHash)) return false;
        return timingSafeEqual(expected, Buffer.from(storedHash, 'hex'));
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      throw new REGISTER_ACCOUNT_TAKEN();
    }
    throw error;
  }
  if (result.kind === 'invalid') throw new REGISTER_CODE_INVALID();
  return {
    ...result.user,
    avatar: getDefaultResourceURLByType(cosBaseUrl, ResourceType.Avatar),
  };
}
