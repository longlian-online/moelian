import { z } from 'zod';
import { publishAll } from '~/server/service/chapter';
import { UNAUTHORIZED_OPERATION } from '~/server/types/business_exception';

const WorkIdParams = z.object({ id: z.coerce.number().int().positive() });

export default defineWrappedResponseHandler(async (event) => {
	const { user } = await requireUserSession(event);
	if (!z.object({ role: z.literal('SuperAdmin') }).safeParse(user).success) {
		throw new UNAUTHORIZED_OPERATION();
	}
	const { id } = WorkIdParams.parse(getRouterParams(event));
	return publishAll(id);
});
