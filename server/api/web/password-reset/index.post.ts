import { ResetPasswordReq } from '#shared/dto/web/password-reset';
import { resetReaderPassword } from '~/server/service/password-reset';

export default defineWrappedResponseHandler(async (event) => {
  const input = ResetPasswordReq.parse(await readBody(event));
  const readerId = await resetReaderPassword(input, useRuntimeConfig(event).redisUrl);
  const { user } = await getUserSession(event);
  if (user?.accountType === 'reader' && user.id === readerId) await clearUserSession(event);
  return { readerId, message: '密码已重置，请使用新密码登录' };
});
