import { listRateLimitPolicies } from '#server/service/rate-limit';

export default defineWrappedResponseHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'private, no-store');
  await requireUserSession(event);
  return listRateLimitPolicies(useRuntimeConfig(event));
});
