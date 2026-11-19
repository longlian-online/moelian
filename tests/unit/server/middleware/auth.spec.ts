import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import type { H3Event } from 'h3';

const mocks = vi.hoisted(() => ({
	getUserSession: vi.fn(),
	findFirst: vi.fn(),
}));
vi.mock('#app/nuxt', () => ({
	useRuntimeConfig: () => ({ privateRoute: ['/api/admin'] }),
}));

let handler: typeof import('~/server/middleware/auth').default;
const event = (path: string) => ({ path }) as H3Event;

beforeAll(async () => {
	vi.stubGlobal('defineEventHandler', (callback: unknown) => callback);
	vi.stubGlobal('useRuntimeConfig', () => ({ privateRoute: ['/api/admin'] }));
	vi.stubGlobal('getUserSession', mocks.getUserSession);
	vi.stubGlobal('useDB', () => ({ user: { findFirst: mocks.findFirst } }));
	handler = (await import('~/server/middleware/auth')).default;
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
	vi.clearAllMocks();
	mocks.getUserSession.mockResolvedValue({ user: { id: 7, accountType: 'admin' } });
	mocks.findFirst.mockResolvedValue({ id: 7 });
});

test('未登录访问后台时拒绝且不查询数据库', async () => {
	mocks.getUserSession.mockResolvedValue({ user: undefined });
	await expect(handler(event('/api/admin/work'))).rejects.toMatchObject({
		statusCode: 401,
		message: '请先登录',
	});
	expect(mocks.findFirst).not.toHaveBeenCalled();
});

test('普通用户或失效管理员不能进入后台', async () => {
	mocks.findFirst.mockResolvedValue(null);
	await expect(handler(event('/api/admin/work'))).rejects.toMatchObject({
		statusCode: 403,
		message: '无权访问后台',
	});
	expect(mocks.findFirst).toHaveBeenCalledWith({
		where: { id: 7, role: 'SuperAdmin', status: 'Enable', deleted_at: null },
		select: { id: true },
	});
});

test.each(['reader', undefined])('拒绝 %s 会话，即使 ID 与管理员相同', async (accountType) => {
	mocks.getUserSession.mockResolvedValue({ user: { id: 7, accountType } });
	await expect(handler(event('/api/admin/work'))).rejects.toMatchObject({ statusCode: 403 });
	expect(mocks.findFirst).not.toHaveBeenCalled();
});

test('有效管理员可以访问后台', async () => {
	expect(await handler(event('/api/admin/work?limit=10'))).toBeUndefined();
	expect(mocks.findFirst).toHaveBeenCalledOnce();
});

test('相似前缀与公开接口不受后台中间件拦截', async () => {
	expect(await handler(event('/api/admin-other'))).toBeUndefined();
	expect(await handler(event('/api/web/work'))).toBeUndefined();
	expect(mocks.getUserSession).not.toHaveBeenCalled();
	expect(mocks.findFirst).not.toHaveBeenCalled();
});
