import { setResponseStatus } from 'h3';

import { submitReaderClassification } from '#server/service/reader-classification';
import { BusinessException } from '#server/types/business_exception';
import { ReaderClassificationSubmitReq } from '#shared/dto/reader-classification';
import { ErrorMap } from '#shared/errors';

const MAX_READER_CLASSIFICATION_BODY_BYTES = 4 * 1024;

export default defineWrappedResponseHandler(async (event) => {
  const parsed = ReaderClassificationSubmitReq.safeParse(
    await readBoundedJson(event, MAX_READER_CLASSIFICATION_BODY_BYTES),
  );
  if (!parsed.success) {
    setResponseStatus(event, 400);
    const { code, message } = ErrorMap.PARAMS_ERROR;
    throw new BusinessException(code, parsed.error.issues[0]?.message ?? message);
  }

  try {
    return await submitReaderClassification(parsed.data);
  } catch (error) {
    if (error instanceof BusinessException) {
      if (error.code === ErrorMap.REQUEST_ID_CONFLICT.code) {
        setResponseStatus(event, 409);
      } else if (
        error.code === ErrorMap.PARAMS_ERROR.code ||
        error.code === ErrorMap.CLASSIFICATION_TAG_STALE.code ||
        error.code === ErrorMap.DATA_NOT_EXISTS.code
      ) {
        setResponseStatus(event, 400);
      }
    }
    throw error;
  }
});
