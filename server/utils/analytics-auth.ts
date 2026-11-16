import { z } from 'zod';
import type { H3Event } from 'h3';
import { UNAUTHORIZED_OPERATION } from '~/server/types/business_exception';
export async function requireAnalyticsAdmin(event: H3Event) {
	const { user } = await requireUserSession(event);
	if (!z.object({ role: z.literal('SuperAdmin') }).safeParse(user).success)
		throw new UNAUTHORIZED_OPERATION();
}
