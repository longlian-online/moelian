import { RegisterReq } from '#shared/dto/web/register';
import type { ReaderSessionRes } from '#shared/dto/session';
import { registerUser } from '~/server/service/registration';
import { establishReaderSession } from '~/server/service/reader-session-state';

export default defineWrappedResponseHandler(async (event): Promise<ReaderSessionRes> => {
  const input = RegisterReq.parse(await readBody(event));
  const config = useRuntimeConfig(event);
  const user = await registerUser(input, config.redisUrl);
  return establishReaderSession(event, user);
});
