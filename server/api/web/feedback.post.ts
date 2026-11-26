import { setResponseStatus } from 'h3';

import { submitFeedback } from '#server/service/feedback';
import { BusinessException, TOO_MANY_REQUESTS } from '#server/types/business_exception';
import {
  FEEDBACK_RATE_LIMIT_MAX_REQUESTS,
  FEEDBACK_RATE_LIMIT_WINDOW_SECONDS,
} from '#shared/constants/feedback';
import { FeedbackSubmitReq } from '#shared/dto/feedback';
import { ErrorMap } from '#shared/errors';

// 1050 个字符即使全部使用 JSON Unicode 转义，也能放入 16 KiB。
const MAX_FEEDBACK_BODY_BYTES = 16 * 1024;

export default defineWrappedResponseHandler(async (event) => {
  const result = FeedbackSubmitReq.safeParse(await readBoundedJson(event, MAX_FEEDBACK_BODY_BYTES));
  if (!result.success) {
    setResponseStatus(event, 400);
    const { code, message } = ErrorMap.PARAMS_ERROR;
    throw new BusinessException(code, result.error.issues[0]?.message ?? message);
  }
  const config = useRuntimeConfig(event);
  const { rateLimit } = config.feedback;
  const { retryAfter } = await submitFeedback(result.data, {
    sourceKey: rateLimitSource(
      event.node.req.socket.remoteAddress,
      getHeader(event, 'x-forwarded-for'),
      config.rateLimit.trustedProxies,
    ),
    windowSeconds: positiveRateLimitValue(
      rateLimit.windowSeconds,
      FEEDBACK_RATE_LIMIT_WINDOW_SECONDS,
    ),
    maxRequests: positiveRateLimitValue(rateLimit.maxRequests, FEEDBACK_RATE_LIMIT_MAX_REQUESTS),
  });
  if (retryAfter !== null) {
    setResponseStatus(event, 429);
    setHeader(event, 'Retry-After', retryAfter);
    throw new TOO_MANY_REQUESTS();
  }
  return null;
});
