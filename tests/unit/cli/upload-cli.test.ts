import { afterEach, describe, expect, test } from 'vitest';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import {
	parseArgs,
	normalizeServer,
	readCredentials,
	saveCredentials,
	retry,
	loadPrepared,
	uploadPrepared,
	createApi,
} from '../../../scripts/moelian-cli/core.mjs';

const dirs: string[] = [];
async function temp() {
	const dir = await mkdtemp(join(tmpdir(), 'moelian-cli-'));
	dirs.push(dir);
	return dir;
}
afterEach(async () => {
	await Promise.all(
		dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
	);
});

test('重复 input 保留全部路径，缺失值和未知选项均失败', () => {
	expect(
		parseArgs([
			'preview',
			'--type',
			'novel',
			'--input',
			'a.docx',
			'--input',
			'b.docx',
		]).options.input,
	).toEqual(['a.docx', 'b.docx']);
	expect(() => parseArgs(['preview', '--input'])).toThrow();
	expect(() => parseArgs(['upload', '--secret', 'value'])).toThrow();
});

test('只接受 HTTPS 或回环 HTTP，不向普通 HTTP 和 URL 凭据发送登录信息', () => {
	expect(normalizeServer('https://example.com/')).toBe('https://example.com');
	expect(normalizeServer('http://127.0.0.1:3000')).toBe(
		'http://127.0.0.1:3000',
	);
	for (const url of [
		'http://example.com',
		'https://user:pass@example.com',
		'https://example.com/path',
		'file:///tmp',
	]) {
		expect(() => normalizeServer(url)).toThrow();
	}
});

test('登录凭据文件仅当前用户可读，读取时不暴露内容', async () => {
	const path = join(await temp(), 'credentials.json');
	await saveCredentials(path, {
		server: 'https://example.com',
		cookie: 'nuxt-session=private',
	});
	expect((await stat(path)).mode & 0o777).toBe(0o600);
	expect(await readCredentials(path)).toEqual({
		server: 'https://example.com',
		cookie: 'nuxt-session=private',
	});
});

test('API 不跟随重定向传递 cookie，远端敏感错误不进入错误消息', async () => {
	const api = createApi(
		{ server: 'https://example.com', cookie: 'private' },
		async () =>
			new Response('https://signed.example/?secret=private', { status: 302 }),
	);
	await expect(api('/api/admin/work?page=1&limit=1')).rejects.toThrow(
		'请求失败（HTTP 302）',
	);
});

test('有限重试成功返回结果，耗尽后停止', async () => {
	let calls = 0;
	expect(
		await retry(
			async () => {
				if (++calls < 3) throw Error('offline');
				return 'ok';
			},
			{ delay: async () => {} },
		),
	).toBe('ok');
	calls = 0;
	await expect(
		retry(
			async () => {
				calls++;
				throw Error('offline');
			},
			{ delay: async () => {} },
		),
	).rejects.toThrow('offline');
	expect(calls).toBe(3);
});

async function fixture() {
	const dir = await temp();
	const body = Buffer.from('image-content');
	await writeFile(join(dir, 'image.webp'), body);
	const manifest = {
		version: 1,
		requestId: '5dfcaea5-083d-4e00-b991-333270c73918',
		workId: 1,
		contentType: 'Manga',
		chapters: [
			{
				clientId: 'chapter-1',
				title: '第一章',
				files: [
					{
						path: 'image.webp',
						name: '000001.webp',
						size: body.length,
						sha256: createHash('sha256').update(body).digest('hex'),
					},
				],
			},
		],
	};
	await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest));
	return { dir, manifest };
}

test('预览文件被修改或越过准备目录时拒绝上传', async () => {
	const { dir, manifest } = await fixture();
	await writeFile(join(dir, 'image.webp'), 'changed');
	await expect(loadPrepared(join(dir, 'manifest.json'))).rejects.toThrow(
		'文件已变更',
	);
	manifest.chapters[0].files[0].path = '../private';
	await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest));
	await expect(loadPrepared(join(dir, 'manifest.json'))).rejects.toThrow(
		'文件路径',
	);
});

test('恢复批次跳过成功文件，并持久化完成结果但不保存上传签名', async () => {
	const { dir } = await fixture();
	const prepared = await loadPrepared(join(dir, 'manifest.json'));
	let putCount = 0;
	let creates = 0;
	const api = async (path: string, options?: { method?: string }) => {
		if (path === '/api/admin/upload-batches') {
			creates++;
			return { id: 'batch-1' };
		}
		if (path.endsWith('/complete')) return { chapterId: 33 };
		return {
			id: 'batch-1',
			status: 'Pending',
			chapters: [
				{
					clientId: 'chapter-1',
					title: '第一章',
					chapterId: null,
					files: [{ name: '000001.webp', size: 13, uploaded: true, url: null }],
				},
			],
		};
	};
	const result = await uploadPrepared(prepared, {
		server: 'https://example.com',
		api,
		put: async () => {
			putCount++;
		},
	});
	expect(result.chapters).toEqual([
		{ clientId: 'chapter-1', chapterId: 33, success: true },
	]);
	expect(putCount).toBe(0);
	await uploadPrepared(prepared, {
		server: 'https://example.com',
		api,
		put: async () => {
			putCount++;
		},
	});
	expect(creates).toBe(1);
	const state = await readFile(join(dir, 'upload-state.json'), 'utf8');
	expect(state).not.toContain('url');
	expect(state).not.toContain('cookie');
});

test('恢复时服务器清单不匹配会拒绝，不能把错误图片写入批次', async () => {
	const { dir } = await fixture();
	const prepared = await loadPrepared(join(dir, 'manifest.json'));
	const api = async (path: string) =>
		path === '/api/admin/upload-batches'
			? { id: 'batch-2' }
			: {
					id: 'batch-2',
					status: 'Pending',
					chapters: [
						{
							clientId: 'chapter-1',
							title: '第一章',
							chapterId: null,
							files: [
								{
									name: '000002.webp',
									size: 13,
									uploaded: false,
									url: 'https://cos.example/?signature=secret',
								},
							],
						},
					],
				};
	await expect(
		uploadPrepared(prepared, {
			server: 'https://example.com',
			api,
			put: async () => {
				throw Error('should not put');
			},
		}),
	).rejects.toThrow('批次文件清单不匹配');
});

test('签名失效重试时重新查询批次，使用新签名完成上传', async () => {
	const { dir } = await fixture();
	const prepared = await loadPrepared(join(dir, 'manifest.json'));
	let reads = 0;
	const api = async (path: string) => {
		if (path === '/api/admin/upload-batches') return { id: 'batch-renew' };
		if (path.endsWith('/complete')) return { chapterId: 40 };
		reads++;
		return {
			id: 'batch-renew',
			status: 'Pending',
			chapters: [
				{
					clientId: 'chapter-1',
					title: '第一章',
					files: [
						{
							name: '000001.webp',
							size: 13,
							uploaded: false,
							url:
								reads === 1
									? 'https://cos.example/expired'
									: 'https://cos.example/fresh',
						},
					],
				},
			],
		};
	};
	const result = await uploadPrepared(prepared, {
		server: 'https://example.com',
		api,
		put: async (url: string) => {
			if (url.endsWith('expired')) throw Error('expired');
		},
	});
	expect(result.success).toBe(true);
});

test('本地清单限制与服务端一致，单章节超过1000文件时提前拒绝', async () => {
	const { dir, manifest } = await fixture();
	const file = manifest.chapters[0].files[0];
	manifest.chapters[0].files = Array.from({ length: 1001 }, (_, i) => ({
		...file,
		name: `${String(i + 1).padStart(6, '0')}.webp`,
	}));
	await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest));
	await expect(loadPrepared(join(dir, 'manifest.json'))).rejects.toThrow(
		'文件清单',
	);
});

test('本地清单拒绝小说同stem图片和多余JSON索引', async () => {
	const { dir, manifest } = await fixture();
	const file = manifest.chapters[0].files[0];
	const novel = {
		...manifest,
		contentType: 'Novel',
		chapters: [
			{
				...manifest.chapters[0],
				files: [
					{ ...file, name: 'index.json' },
					{ ...file, name: 'placeholder_1.png' },
					{ ...file, name: 'placeholder_1.jpg' },
				],
			},
		],
	};
	await writeFile(join(dir, 'manifest.json'), JSON.stringify(novel));
	await expect(loadPrepared(join(dir, 'manifest.json'))).rejects.toThrow(
		'文件名',
	);
	novel.chapters[0].files = [
		{ ...file, name: 'index.json' },
		{ ...file, name: 'extra.json' },
	];
	await writeFile(join(dir, 'manifest.json'), JSON.stringify(novel));
	await expect(loadPrepared(join(dir, 'manifest.json'))).rejects.toThrow(
		'索引',
	);
});
