import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { createApp, defineEventHandler, readBody, toNodeListener } from 'h3';
import { z } from 'zod';
import logger from '~/server/lib/winston';
import { BusinessException } from '~/server/types/business_exception';
import { contentExtractHandler } from '~/server/service/chapter';

vi.mock('~/server/lib/winston', () => ({ default: { info: vi.fn(), error: vi.fn() } }));
vi.mock('~/server/service/chapter', () => ({ contentExtractHandler: vi.fn() }));

const hook = vi.fn();
vi.stubGlobal('defineNitroPlugin', (setup: (app: { hooks: { hook: typeof hook } }) => unknown) => {
	setup({ hooks: { hook } });
	return setup;
});
vi.stubGlobal('defineEventHandler', defineEventHandler);
vi.stubGlobal('readBody', readBody);
await import('~/server/plugins/observability');
const { defineWrappedResponseHandler } = await import('~/server/utils/handler');
const { default: novelCallback } = await import('~/server/api/callback/cos_novel_extract_completed.post');

const callbacks = Object.fromEntries(hook.mock.calls);
const servers: ReturnType<typeof createServer>[] = [];
afterEach(async () => {
	vi.mocked(logger.info).mockClear();
	vi.mocked(logger.error).mockClear();
	await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => {
		server.closeAllConnections();
		server.close(() => resolve());
	})));
});

async function serve(handler: ReturnType<typeof defineEventHandler>) {
	const app = createApp({
		onRequest: callbacks.request,
		onAfterResponse: callbacks.afterResponse,
		onError: (error, event) => callbacks.error(error, { event }),
	});
	app.use(handler);
	const server = createServer(toNodeListener(app));
	servers.push(server);
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('未能分配端口');
	return `http://127.0.0.1:${address.port}`;
}

describe('请求日志', () => {
	it('小说解压失败交由全局入口记录一次，保留请求标识和堆栈', async () => {
		vi.mocked(contentExtractHandler).mockRejectedValueOnce(new Error('解压服务失败'));
		const url = await serve(novelCallback);
		const response = await fetch(url, {
			method: 'POST',
			headers: { 'content-type': 'application/xml' },
			body: '<Response><WorkflowExecution><State>Success</State><WorkflowName>小说解压</WorkflowName><Object>novel-key</Object></WorkflowExecution></Response>',
		});
		await response.text();
		expect(response.status).toBe(500);
		expect(contentExtractHandler).toHaveBeenCalledWith('novel-key', 'Novel');
		expect(logger.error).toHaveBeenCalledTimes(1);
		expect(logger.error).toHaveBeenCalledWith('服务端请求或运行时异常', expect.objectContaining({
			request_id: response.headers.get('x-request-id'),
			error: expect.objectContaining({ message: '解压服务失败', stack: expect.any(String) }),
		}));
	});

	it('并发请求分别返回标识，摘要不记录 URL 参数或客户端标识', async () => {
		const url = await serve(defineEventHandler(async (event) => {
			event.context.matchedRoute = { path: '/api/work/:id', handlers: {} };
			await new Promise((resolve) => setTimeout(resolve, 5));
			return { code: 40001 };
		}));
		const responses = await Promise.all([1, 2].map(() => fetch(`${url}/api/work/1?token=private`, {
			headers: { 'X-Request-Id': 'forged' },
		})));
		await Promise.all(responses.map((response) => response.text()));
		const ids = responses.map((response) => response.headers.get('x-request-id'));
		expect(new Set(ids).size).toBe(2);
		expect(ids).not.toContain('forged');
		expect(logger.info).toHaveBeenCalledTimes(2);
		expect(logger.info).toHaveBeenCalledWith('请求完成', expect.objectContaining({
			route: '/api/work/:id', status_code: 200, business_code: 40001,
			request_id: expect.any(String), duration_ms: expect.any(Number),
		}));
		expect(JSON.stringify(vi.mocked(logger.info).mock.calls)).not.toMatch(/private|forged/);
	});

	it('系统异常只记录一次，业务和校验失败保留原响应', async () => {
		let failure: unknown = new Error('系统失败');
		const url = await serve(defineWrappedResponseHandler(() => { throw failure; }));
		const system = await fetch(url).then((response) => response.json());
		expect(system.code).not.toBe(0);
		expect(logger.error).toHaveBeenCalledTimes(1);
		failure = new BusinessException(123, '业务拒绝');
		expect(await fetch(url).then((response) => response.json())).toEqual({ code: 123, message: '业务拒绝' });
		const invalid = z.string().safeParse(123);
		if (invalid.success) throw new Error('预期校验失败');
		failure = invalid.error;
		expect(await fetch(url).then((response) => response.json())).toMatchObject({ code: 1 });
		expect(logger.error).toHaveBeenCalledTimes(1);
	});
});
