import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

// 在 pnpm build 后运行，所有测试请求均在访问数据库前返回。
const exported = [];
const collector = createServer(async (req, res) => {
	const chunks = [];
	for await (const chunk of req) chunks.push(Buffer.from(chunk));
	exported.push(Buffer.concat(chunks));
	res.writeHead(200, { 'content-type': 'application/x-protobuf' }).end();
});
collector.listen(0, '127.0.0.1');
await once(collector, 'listening');

try {
	for (const preload of [false, true]) {
		const socket = createServer();
		socket.listen(0, '127.0.0.1');
		await once(socket, 'listening');
		const port = socket.address().port;
		await new Promise((resolve) => socket.close(resolve));
		const child = spawn(process.execPath, [
			...(preload ? ['--import', './observability/logs.mjs'] : []),
			'.output/server/index.mjs',
		], {
			windowsHide: true,
			env: {
				...process.env, NODE_ENV: 'production', HOST: '127.0.0.1', PORT: String(port),
				NITRO_HOST: '127.0.0.1', NITRO_PORT: String(port),
				NUXT_SESSION_PASSWORD: 'local-smoke-test-password-only-at-least-32-characters',
				DATABASE_URL: 'postgresql://smoke:smoke@127.0.0.1:1/smoke',
				OTEL_SDK_DISABLED: 'false', OTEL_LOGS_EXPORTER: 'otlp',
				OTEL_SERVICE_NAME: 'moelian-production-smoke',
				OTEL_RESOURCE_ATTRIBUTES: 'deployment.environment.name=test',
				OTEL_EXPORTER_OTLP_LOGS_HEADERS: '', OTEL_EXPORTER_OTLP_HEADERS: '',
				OTEL_EXPORTER_OTLP_LOGS_COMPRESSION: 'none',
				OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `http://127.0.0.1:${collector.address().port}/v1/logs`,
			},
		});
		let stdout = '';
		child.stdout.on('data', (chunk) => { stdout += chunk.toString(); });
		child.stderr.resume();
		const exited = once(child, 'exit');
		try {
			for (let attempt = 0; !stdout.includes('Listening on') && attempt < 100; attempt++) {
				assert.equal(child.exitCode, null, '生产服务提前退出');
				await delay(100);
			}
			assert.ok(stdout.includes('Listening on'), '生产服务未能就绪');
			const responses = await Promise.all([1, 2].map(() => fetch(
				`http://127.0.0.1:${port}/api/admin/work?token=smoke-private`,
				{ headers: { 'X-Request-Id': 'forged' } },
			)));
			const ids = responses.map((response) => response.headers.get('x-request-id'));
			assert.ok(ids.every((id) => id && id !== 'forged'));
			assert.equal(new Set(ids).size, 2);
			for (const response of responses) assert.equal((await response.json()).code, 40001);
			// 通过参数校验失败验证已匹配的 API 路由，不执行 Prisma 查询。
			const invalid = await fetch(`http://127.0.0.1:${port}/api/web/work/invalid`);
			assert.equal((await invalid.json()).code, 1);
			for (let attempt = 0; attempt < 50; attempt++) {
				if (ids.every((id) => exported.some((body) => body.includes(Buffer.from(id))))) break;
				await delay(100);
			}
			const records = stdout.split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
			for (const id of ids) {
				const summaries = records.filter((record) => record.request_id === id && record.event === 'http.request.completed');
				assert.equal(summaries.length, 1);
				assert.equal(summaries[0].business_code, 40001);
				assert.equal(exported.filter((body) => body.includes(Buffer.from(id))).length, 1);
			}
			assert.ok(records.some((record) => record.route === '/api/web/work/:id' && record.business_code === 1));
			assert.ok(!stdout.includes('smoke-private'));
			assert.ok(!exported.some((body) => body.includes(Buffer.from('smoke-private'))));
			console.log(`生产构建日志验证通过（预加载：${preload}）`);
		} finally {
			child.kill();
			await exited;
		}
	}
} finally {
	collector.closeAllConnections();
	await new Promise((resolve) => collector.close(resolve));
}
