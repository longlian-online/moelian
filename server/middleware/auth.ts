import { createError } from 'h3';

export default defineEventHandler(async (event) => {
	const path = event.path.split('?')[0];
	const privateRoutes: string[] = useRuntimeConfig(event).privateRoute;
	const isPrivateRoute = privateRoutes.some(
		(prefix) => path === prefix || path.startsWith(`${prefix}/`),
	);
	if (!isPrivateRoute) return;

	const session = await getUserSession(event);
	if (!session.user?.id) {
		throw createError({ statusCode: 401, message: '请先登录' });
	}

	if (session.user.accountType !== 'admin') {
		throw createError({ statusCode: 403, message: '无权访问后台' });
	}

	// 每次请求核对当前账号，避免降权、停用或软删除后仍凭旧 Cookie 访问后台。
	const admin = await useDB().user.findFirst({
		where: {
			id: session.user.id,
			role: 'SuperAdmin',
			status: 'Enable',
			deleted_at: null,
		},
		select: { id: true },
	});
	if (!admin) {
		throw createError({ statusCode: 403, message: '无权访问后台' });
	}
});
