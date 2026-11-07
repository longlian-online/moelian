import { afterEach, expect, test } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { login, run } from '../../../scripts/moelian-cli/commands.mjs';
const dirs: string[] = [];
async function temp() {
	const dir = await mkdtemp(join(tmpdir(), 'moelian-login-'));
	dirs.push(dir);
	return dir;
}
afterEach(async () => {
	await Promise.all(
		dirs.splice(0).map((d) => rm(d, { recursive: true, force: true })),
	);
});

test('登录保存分块 cookie 但不返回凭据或密码', async () => {
	const file = join(await temp(), 'credentials.json');
	const result = await login(
		{
			server: 'https://example.com',
			username: 'admin',
			password: 'private-password',
			config: file,
		},
		async (_url: unknown, options?: RequestInit) => {
			expect(options?.redirect).toBe('error');
			expect(JSON.parse(String(options?.body))).toEqual({
				username: 'admin',
				password: 'private-password',
			});
			const headers = new Headers();
			headers.append('set-cookie', 'nuxt-session.0=part1; Path=/; HttpOnly');
			headers.append('set-cookie', 'nuxt-session.1=part2; Path=/; HttpOnly');
			return new Response(
				JSON.stringify({
					code: 0,
					data: { id: 1, role: 'SuperAdmin', nickname: '管理员' },
				}),
				{ headers },
			);
		},
	);
	expect(result).toEqual({
		loggedIn: true,
		server: 'https://example.com',
		user: { id: 1, nickname: '管理员', role: 'SuperAdmin' },
	});
	expect(JSON.stringify(result)).not.toContain('part1');
	expect(await readFile(file, 'utf8')).not.toContain('private-password');
	expect(JSON.parse(await readFile(file, 'utf8')).cookie).toBe(
		'nuxt-session.0=part1; nuxt-session.1=part2',
	);
});

test('普通用户登录不会保存管理凭据', async () => {
	const file = join(await temp(), 'credentials.json');
	await expect(
		login(
			{
				server: 'https://example.com',
				username: 'user',
				password: 'pass',
				config: file,
			},
			async () =>
				new Response(JSON.stringify({ code: 0, data: { role: 'Normal' } })),
		),
	).rejects.toThrow('管理员');
	await expect(readFile(file)).rejects.toThrow();
});

test('help 输出结构化说明而无需登录', async () => {
	const result = await run(['help']);
	expect(result.commands).toContain('preview');
	expect(result.commands).toContain('upload');
});

test('命令通过真实本地 API 使用 Cookie 读取章节，JSON 查询保持作品范围', async () => {
	const { createServer } = await import('node:http');
	const server = createServer((request, response) => {
		if (request.headers.cookie !== 'nuxt-session=private') {
			response.writeHead(401);
			response.end();
			return;
		}
		const url = new URL(request.url ?? '', 'http://localhost');
		if (
			url.pathname !== '/api/admin/chapter' ||
			url.searchParams.get('workId') !== '9'
		) {
			response.writeHead(400);
			response.end();
			return;
		}
		response.setHeader('content-type', 'application/json');
		response.end(
			JSON.stringify({
				code: 0,
				data: { list: [{ id: 12, title: '第十二章' }], total: 1 },
			}),
		);
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	try {
		const address = server.address();
		if (!address || typeof address === 'string') throw Error('no address');
		const config = join(await temp(), 'credentials.json');
		await writeFile(
			config,
			JSON.stringify({
				server: `http://127.0.0.1:${address.port}`,
				cookie: 'nuxt-session=private',
			}),
		);
		expect(
			await run(['chapters', '--work-id', '9', '--config', config]),
		).toEqual({ list: [{ id: 12, title: '第十二章' }], total: 1 });
	} finally {
		server.closeAllConnections();
		await new Promise<void>((resolve, reject) =>
			server.close((e) => (e ? reject(e) : resolve())),
		);
	}
});

test('CLI 追加标签使用独立的 POST 接口，并合并重复标签 ID', async () => {
	const config = join(await temp(), 'credentials.json');
	await writeFile(
		config,
		JSON.stringify({
			server: 'https://example.com',
			cookie: 'nuxt-session=private',
		}),
	);
	const fetchImpl = async (url: string, options: RequestInit) => {
		expect(url).toBe('https://example.com/api/admin/work/9/tags');
		expect(options.method).toBe('POST');
		expect(JSON.parse(String(options.body))).toEqual({ tag_ids: [2, 5] });
		return Response.json({
			code: 0,
			data: { workId: 9, tagIds: [2, 5], added: 1 },
		});
	};
	expect(
		await run(
			[
				'work-tags-add',
				'--work-id',
				'9',
				'--tag-id',
				'2',
				'--tag-id',
				'5',
				'--tag-id',
				'2',
				'--config',
				config,
			],
			{ fetchImpl },
		),
	).toEqual({ workId: 9, tagIds: [2, 5], added: 1 });
});
