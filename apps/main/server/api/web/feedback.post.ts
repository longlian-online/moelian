import { setResponseStatus } from 'h3';

import { submitFeedback } from '#server/service/feedback';
import { BusinessException } from '#server/types/business_exception';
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
  await submitFeedback(result.data);
  return null;
});
