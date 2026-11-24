import { VerifyResetEmailReq } from '#shared/dto/web/password-reset';
import { verifyResetEmail } from '~/server/service/password-reset';

export default defineWrappedResponseHandler(async (event) => {
  const input = VerifyResetEmailReq.parse(await readBody(event));
  const config = useRuntimeConfig(event);
  return verifyResetEmail(input, config.emailCodeSecret, { redisUrl: config.redisUrl, ...config.emailCode });
});
