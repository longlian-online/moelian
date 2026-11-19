import { SendRegisterCodeReq } from '#shared/dto/web/email-code';
import { sendRegisterCode } from '~/server/service/email-verification';

export default defineWrappedResponseHandler(async (event) => {
  const { email } = SendRegisterCodeReq.parse(await readBody(event));
  const config = useRuntimeConfig(event);
  await sendRegisterCode(email, {
    smtp: config.smtp,
    emailCodeSecret: config.emailCodeSecret,
    rateLimit: {
      redisUrl: config.redisUrl,
      codeTtlSeconds: config.emailCode.codeTtlSeconds,
      cooldownSeconds: config.emailCode.cooldownSeconds,
      dailyLimit: config.emailCode.dailyLimit,
    },
  });
  return { message: '验证码已发送，请检查邮箱' };
});
