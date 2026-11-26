import { setResponseStatus } from 'h3';

import { submitFeedback } from '#server/service/feedback';
import { BusinessException } from '#server/types/business_exception';
import {
  FEEDBACK_RATE_LIMIT_MAX_REQUESTS,
  FEEDBACK_RATE_LIMIT_WINDOW_SECONDS,
} from '#shared/constants/feedback';
import { FeedbackSubmitReq } from '#shared/dto/feedback';
import { ErrorMap } from '#shared/errors';

// 1050 个字符即使全部使用 JSON Unicode 转义，也能放入 16 KiB。
const MAX_FEEDBACK_BODY_BYTES = 16 * 1024;

export default defineRateLimitedHandler({
  async validate(event) {
    const result = FeedbackSubmitReq.safeParse(
      await readBoundedJson(event, MAX_FEEDBACK_BODY_BYTES),
    );
    if (!result.success) {
      setResponseStatus(event, 400);
      const { code, message } = ErrorMap.PARAMS_ERROR;
      throw new BusinessException(code, result.error.issues[0]?.message ?? message);
    }
    return result.data;
  },
  rateLimit: {
    scope: 'feedback',
    windowSeconds: FEEDBACK_RATE_LIMIT_WINDOW_SECONDS,
    maxRequests: FEEDBACK_RATE_LIMIT_MAX_REQUESTS,
    getOverrides: (config) => config.feedback.rateLimit,
  },
  async handle(feedback) {
    await submitFeedback(feedback);
    return null;
  },
});
