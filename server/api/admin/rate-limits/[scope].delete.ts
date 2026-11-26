import { updateRateLimitPolicy } from '#server/service/rate-limit';

export default defineWrappedResponseHandler(async (event) => {
  await requireUserSession(event);
  await updateRateLimitPolicy(getRouterParam(event, 'scope') ?? '', null);
  return null;
});
