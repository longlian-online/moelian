import { updateRateLimitPolicy } from '#server/service/rate-limit';
import { RateLimitSettings } from '#shared/dto/rate-limit';

export default defineWrappedResponseHandler(async (event) => {
  await requireUserSession(event);
  const scope = getRouterParam(event, 'scope') ?? '';
  const settings = RateLimitSettings.parse(await readBody(event));
  await updateRateLimitPolicy(scope, settings);
  return null;
});
