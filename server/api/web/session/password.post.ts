import { ReaderPasswordLoginReq } from '#shared/dto/session';
import { loginReader } from '~/server/service/reader-session';
import { establishReaderSession } from '~/server/service/reader-session-state';

export default defineWrappedResponseHandler(async (event) => {
  const input = ReaderPasswordLoginReq.parse(await readBody(event));
  const config = useRuntimeConfig(event);
  const user = await loginReader(input, { ...config.readerPassword, redisUrl: config.redisUrl });
  return establishReaderSession(event, user);
});
