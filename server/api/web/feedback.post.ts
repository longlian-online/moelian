import { setResponseStatus } from 'h3';

import { submitFeedback } from '#server/service/feedback';
import { BusinessException } from '#server/types/business_exception';
import { runIdempotentWrite } from '#server/utils/idempotent-write';
import { FeedbackSubmitReq } from '#shared/dto/feedback';
import { ErrorMap } from '#shared/errors';

const scope = 'feedback';

// 1050 个字符即使全部使用 JSON Unicode 转义，也能放入 16 KiB。
const MAX_FEEDBACK_BODY_BYTES = 16 * 1024;

export default defineRateLimitedHandler<FeedbackSubmitReq, null>({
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
  rateLimit: scope,
  around: (feedback, event, run) =>
    runIdempotentWrite(event, scope, [feedback.content, feedback.contact ?? null], run),
  async handle(feedback, _event, tx) {
    await submitFeedback(feedback, tx);
    return null;
  },
});
