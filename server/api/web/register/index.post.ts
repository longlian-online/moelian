import { RegisterReq } from '#shared/dto/web/register';
import type { SessionCreateRes } from '#shared/dto/session';
import { registerUser } from '~/server/service/registration';

export default defineWrappedResponseHandler(async (event): Promise<SessionCreateRes> => {
  const input = RegisterReq.parse(await readBody(event));
  const config = useRuntimeConfig(event);
  const user = await registerUser(input, config.emailCodeSecret, config.storage.cos.url);
  await setUserSession(event, { user });
  return user;
});
