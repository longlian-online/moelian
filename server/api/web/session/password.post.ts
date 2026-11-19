import { ReaderPasswordLoginReq } from '#shared/dto/session';
import { loginReader } from '~/server/service/reader-session';

export default defineWrappedResponseHandler(async (event) => {
  const input = ReaderPasswordLoginReq.parse(await readBody(event));
  const config = useRuntimeConfig(event);
  const user = await loginReader(input, { ...config.readerPassword, redisUrl: config.redisUrl });
  await replaceUserSession(event, { user });
  return user;
});
