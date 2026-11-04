import { useDB } from '../utils/db';
import { createError, defineEventHandler, setResponseHeader } from 'h3';

export default defineEventHandler(async (event) => {
	setResponseHeader(event, 'Cache-Control', 'no-store');
	try {
		await useDB().$queryRaw`SELECT 1`;
		return { status: 'ok' };
	} catch {
		throw createError({
			statusCode: 503,
			statusMessage: 'Database unavailable',
		});
	}
});
