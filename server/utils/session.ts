import type { H3Event } from 'h3';
import { z } from 'zod';

import { UNAUTHORIZED } from '~/server/types/business_exception';

const SessionUserSchema = z.object({
  user: z.object({
    id: z.number().int().positive(),
  }),
});

export const requireSessionUser = async (event: H3Event) => {
  const session: unknown = await requireUserSession(event);
  const result = SessionUserSchema.safeParse(session);
  if (!result.success) throw new UNAUTHORIZED();
  return result.data.user;
};
