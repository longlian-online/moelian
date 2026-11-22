import type { H3Event } from 'h3';
import { z } from 'zod';

import { UNAUTHORIZED_OPERATION } from '~/server/types/business_exception';

const UploadAdminSessionSchema = z.object({
  user: z.object({
    id: z.number().int().positive(),
    role: z.literal('SuperAdmin'),
  }),
});

export const requireUploadAdmin = async (event: H3Event) => {
  const session: unknown = await requireUserSession(event);
  const result = UploadAdminSessionSchema.safeParse(session);
  if (!result.success) throw new UNAUTHORIZED_OPERATION();
  return result.data.user;
};
