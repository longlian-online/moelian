import { getAdminWorkReaderClassificationSummary } from '#server/service/reader-classification';

export default defineWrappedResponseHandler(async (event) => {
  setHeader(event, 'Cache-Control', 'private, no-store');
  await requireUserSession(event);
  return getAdminWorkReaderClassificationSummary(getId(event));
});
