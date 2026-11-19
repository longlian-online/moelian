import { VerifyRegisterEmailReq } from '#shared/dto/web/register';
import { verifyRegistrationEmail } from '~/server/service/registration';

export default defineWrappedResponseHandler(async (event) => {
  const input = VerifyRegisterEmailReq.parse(await readBody(event));
  const config = useRuntimeConfig(event);
  return verifyRegistrationEmail(input, config.emailCodeSecret, {
    redisUrl: config.redisUrl,
    codeTtlSeconds: config.emailCode.codeTtlSeconds,
    cooldownSeconds: config.emailCode.cooldownSeconds,
    dailyLimit: config.emailCode.dailyLimit,
  });
});
