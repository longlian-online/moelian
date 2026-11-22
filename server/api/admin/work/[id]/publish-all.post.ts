import { z } from 'zod';

import { publishAll } from '~/server/service/chapter';
import { requireUploadAdmin } from '~/server/utils/upload-auth';

const WorkIdParams = z.object({ id: z.coerce.number().int().positive() });

export default defineWrappedResponseHandler(async (event) => {
  await requireUploadAdmin(event);
  const { id } = WorkIdParams.parse(getRouterParams(event));
  return publishAll(id);
});
