import type { H3Event } from 'h3';
import { z } from 'zod';

import { UNAUTHORIZED_OPERATION } from '~/server/types/business_exception';
export const requireUploadAdmin = async (event: H3Event) => {
  const { user } = await requireUserSession(event);
  const result = z
    .object({ id: z.number().int().positive(), role: z.literal('SuperAdmin') })
    .safeParse(user);
  if (!result.success) throw new UNAUTHORIZED_OPERATION();
  return result.data;
};
