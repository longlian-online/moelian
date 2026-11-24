import { SendResetCodeReq } from '#shared/dto/web/password-reset';
import { sendResetCode } from '~/server/service/email-verification';

export default defineWrappedResponseHandler(async (event) => {
  const { email } = SendResetCodeReq.parse(await readBody(event));
  const config = useRuntimeConfig(event);
  await sendResetCode(email, {
    smtp: config.smtp, emailCodeSecret: config.emailCodeSecret,
    rateLimit: { redisUrl: config.redisUrl, ...config.emailCode },
  });
  return { message: '验证码已发送，请检查邮箱' };
});
