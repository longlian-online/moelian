import { SendRegisterCodeReq } from '#shared/dto/web/email-code';
import { sendRegisterCode } from '~/server/service/email-verification';

export default defineWrappedResponseHandler(async (event) => {
  const { email } = SendRegisterCodeReq.parse(await readBody(event));
  const config = useRuntimeConfig(event);
  await sendRegisterCode(email, { smtp: config.smtp, emailCodeSecret: config.emailCodeSecret });
  return { message: '如果该邮箱可以注册，验证码将发送至该邮箱' };
});
