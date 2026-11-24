import { EmailLoginReq } from '#shared/dto/web/email-login';
import type { ReaderSessionRes } from '#shared/dto/session';
import { loginByEmailCode } from '~/server/service/email-login';
import { establishReaderSession } from '~/server/service/reader-session-state';

export default defineWrappedResponseHandler(async (event): Promise<ReaderSessionRes> => {
  const input = EmailLoginReq.parse(await readBody(event));
  const config = useRuntimeConfig(event);
  const user = await loginByEmailCode(input, config.emailCodeSecret, config.storage.cos.url, {
    redisUrl: config.redisUrl,
    codeTtlSeconds: config.emailCode.codeTtlSeconds,
    cooldownSeconds: config.emailCode.cooldownSeconds,
  });
  return establishReaderSession(event, user);
});
