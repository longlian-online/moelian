import { createHash } from 'node:crypto';
import {
	mkdir,
	readFile,
	writeFile,
	chmod,
	rename,
	realpath,
} from 'node:fs/promises';
import { dirname, resolve, relative, isAbsolute, join } from 'node:path';

export class CliError extends Error {
	constructor(message, exitCode = 1) {
		super(message);
		this.name = 'CliError';
		this.exitCode = exitCode;
	}
}
const valueOptions = new Set([
	'server',
	'config',
	'username',
	'type',
	'work-id',
	'input',
	'output',
	'title',
	'manifest',
	'page',
	'limit',
	'tag-id',
	'name',
]);
const flagOptions = new Set(['password-stdin', 'help']);
export function parseArgs(args) {
	const [command = 'help', ...rest] = args[0]?.startsWith('--')
		? ['help', ...args]
		: args;
	const options = {};
	for (let i = 0; i < rest.length; i++) {
		const token = rest[i];
		if (!token.startsWith('--'))
			throw new CliError('参数必须使用 --名称 值', 2);
		const key = token.slice(2);
		if (!valueOptions.has(key) && !flagOptions.has(key))
			throw new CliError(`未知选项：--${key}`, 2);
		if (flagOptions.has(key)) {
			options[key] = true;
			continue;
		}
		const value = rest[++i];
		if (!value || value.startsWith('--'))
			throw new CliError(`--${key} 缺少值`, 2);
		if (key === 'input' || key === 'tag-id')
			options[key] = [...(options[key] ?? []), value];
		else {
			if (Object.hasOwn(options, key))
				throw new CliError(`重复选项：--${key}`, 2);
			options[key] = value;
		}
	}
	return { command, options };
}
export function normalizeServer(value) {
	let url;
	try {
		url = new URL(value);
	} catch {
		throw new CliError('服务地址无效', 2);
	}
	const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
	if (
		(url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) ||
		url.username ||
		url.password ||
		url.pathname !== '/' ||
		url.search ||
		url.hash
	)
		throw new CliError(
			'服务地址必须为 HTTPS 根地址，或本机回环 HTTP 地址，且不能含凭据',
			2,
		);
	return url.origin;
}
export async function saveCredentials(path, credentials) {
	const parent = dirname(path);
	await mkdir(parent, { recursive: true, mode: 0o700 });
	const tmp = `${path}.${process.pid}.tmp`;
	await writeFile(tmp, JSON.stringify(credentials), {
		mode: 0o600,
		flag: 'wx',
	});
	await chmod(tmp, 0o600);
	await rename(tmp, path);
	await chmod(path, 0o600);
}
export async function readCredentials(path) {
	try {
		const data = JSON.parse(await readFile(path, 'utf8'));
		if (
			typeof data.cookie !== 'string' ||
			!data.cookie ||
			/[\r\n]/.test(data.cookie)
		)
			throw Error();
		return { server: normalizeServer(data.server), cookie: data.cookie };
	} catch (error) {
		if (error?.code === 'ENOENT')
			throw new CliError('尚未登录，请先执行 login', 3);
		throw new CliError('登录文件无效，请重新登录', 3);
	}
}
export function createApi({ server, cookie }, fetchImpl = fetch) {
	const origin = normalizeServer(server);
	return async (path, { method = 'GET', body } = {}) => {
		if (!path.startsWith('/api/') || path.startsWith('//'))
			throw new CliError('API 路径无效', 2);
		let response;
		try {
			response = await fetchImpl(`${origin}${path}`, {
				method,
				headers: {
					...(cookie ? { cookie } : {}),
					...(body ? { 'content-type': 'application/json' } : {}),
				},
				body: body ? JSON.stringify(body) : undefined,
				redirect: 'error',
				signal: AbortSignal.timeout(30_000),
			});
		} catch {
			throw new CliError('无法连接服务，请检查网络后重试', 4);
		}
		if (!response.ok)
			throw new CliError(
				`请求失败（HTTP ${response.status}）`,
				response.status === 401 || response.status === 403 ? 3 : 4,
			);
		let result;
		try {
			result = await response.json();
		} catch {
			throw new CliError('服务返回无效响应', 4);
		}
		if (result.code !== 0) {
			const auth = result.code === 40001 || result.code === 40008;
			throw new CliError(
				auth
					? '登录已失效或无管理员权限'
					: `业务请求未完成（代码 ${Number.isFinite(result.code) ? result.code : '未知'}），请在管理端查看原因`,
				auth ? 3 : 1,
			);
		}
		return result.data;
	};
}
export async function retry(
	action,
	{
		attempts = 3,
		delay = (ms) => new Promise((r) => setTimeout(r, ms)),
		shouldRetry = () => true,
	} = {},
) {
	for (let i = 0; i < attempts; i++) {
		try {
			return await action();
		} catch (error) {
			if (i === attempts - 1 || !shouldRetry(error)) throw error;
			await delay(500 * 2 ** i);
		}
	}
}
export const digest = (buffer) =>
	createHash('sha256').update(buffer).digest('hex');
const validId = (value) =>
	typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
export async function loadPrepared(manifestPath) {
	const path = resolve(manifestPath);
	const dir = await realpath(dirname(path));
	let manifest;
	try {
		manifest = JSON.parse(await readFile(path, 'utf8'));
	} catch {
		throw new CliError('无法读取预览清单', 2);
	}
	if (
		manifest.version !== 1 ||
		!validId(manifest.requestId) ||
		!Number.isSafeInteger(manifest.workId) ||
		manifest.workId < 1 ||
		!['Manga', 'Novel'].includes(manifest.contentType) ||
		!Array.isArray(manifest.chapters) ||
		!manifest.chapters.length ||
		manifest.chapters.length > 100
	)
		throw new CliError('预览清单格式无效', 2);
	const ids = new Set(),
		titles = new Set(),
		targets = new Set();
	let totalBytes = 0,
		totalFiles = 0;
	for (const chapter of manifest.chapters) {
		if (
			!validId(chapter.clientId) ||
			ids.has(chapter.clientId) ||
			typeof chapter.title !== 'string' ||
			!chapter.title.trim() ||
			chapter.title.length > 128 ||
			titles.has(chapter.title.trim()) ||
			!Array.isArray(chapter.files) ||
			!chapter.files.length ||
			chapter.files.length > 1000
		)
			throw new CliError('章节标题、标识或文件清单无效', 2);
		chapter.title = chapter.title.trim();
		ids.add(chapter.clientId);
		titles.add(chapter.title);
		if (
			chapter.chapterId !== undefined &&
			(!Number.isSafeInteger(chapter.chapterId) || chapter.chapterId < 1)
		)
			throw new CliError('替换章节 ID 无效', 2);
		if (chapter.chapterId) {
			if (targets.has(chapter.chapterId))
				throw new CliError('不能重复替换同一章节', 2);
			targets.add(chapter.chapterId);
		}
		const names = new Set(),
			stems = new Set();
		for (let i = 0; i < chapter.files.length; i++) {
			const file = chapter.files[i];
			if (
				typeof file.path !== 'string' ||
				isAbsolute(file.path) ||
				file.path.split(/[\\/]/).includes('..')
			)
				throw new CliError('文件路径必须位于预览目录内', 2);
			let absolute;
			try {
				absolute = await realpath(resolve(dir, file.path));
			} catch {
				throw new CliError('预览文件不存在，请重新 preview', 2);
			}
			const rel = relative(dir, absolute);
			if (rel.startsWith('..') || isAbsolute(rel))
				throw new CliError('文件路径不能越过预览目录', 2);
			if (
				!Number.isSafeInteger(file.size) ||
				file.size < 1 ||
				file.size > 50 * 1024 * 1024 ||
				typeof file.sha256 !== 'string' ||
				!/^[a-f0-9]{64}$/.test(file.sha256)
			)
				throw new CliError('文件校验信息无效', 2);
			if (file.name === 'index.json' && file.size > 10 * 1024 * 1024)
				throw new CliError('小说索引不能超过10MB', 2);
			totalBytes += file.size;
			totalFiles++;
			if (totalBytes > 2147483647 || totalFiles > 10000)
				throw new CliError('单批次不能超过2GB或10000个文件', 2);
			const data = await readFile(absolute);
			if (data.length !== file.size || digest(data) !== file.sha256)
				throw new CliError(`文件已变更，请重新 preview：${file.path}`, 2);
			// Array order is authoritative: editing the manga list also changes target numbering.
			if (manifest.contentType === 'Manga')
				file.name = `${String(i + 1).padStart(6, '0')}.webp`;
			if (
				typeof file.name !== 'string' ||
				file.name.length > 128 ||
				!/^[a-zA-Z0-9_-]+\.(webp|png|jpg|jpeg|gif|bmp|avif|json)$/i.test(
					file.name,
				) ||
				names.has(file.name)
			)
				throw new CliError('目标文件名无效或重复', 2);
			const stem = file.name.replace(/\.[^.]+$/, '').toLowerCase();
			if (stems.has(stem)) throw new CliError('目标文件名标识重复', 2);
			if (
				manifest.contentType === 'Novel' &&
				/\.json$/i.test(file.name) &&
				file.name !== 'index.json'
			)
				throw new CliError('小说只允许 index.json 索引', 2);
			stems.add(stem);
			names.add(file.name);
			file.absolutePath = absolute;
		}
		if (manifest.contentType === 'Novel') {
			if (!names.has('index.json'))
				throw new CliError('小说缺少 index.json', 2);
			let index;
			try {
				index = JSON.parse(
					await readFile(
						chapter.files.find((f) => f.name === 'index.json').absolutePath,
						'utf8',
					),
				);
			} catch {
				throw new CliError('小说正文索引无效', 2);
			}
			const imageStems = new Set(
				chapter.files
					.filter((f) => f.name !== 'index.json')
					.map((f) => f.name.replace(/\.[^.]+$/, '')),
			);
			if (
				!Array.isArray(index) ||
				!index.length ||
				index.length > 100000 ||
				index.some(
					(item) =>
						!item ||
						!(
							(item.type === 'text' &&
								typeof item.content === 'string' &&
								item.content.length <= 2_000_000) ||
							(item.type === 'img' &&
								typeof item.url === 'string' &&
								/^[A-Za-z0-9_-]+$/.test(item.url) &&
								imageStems.has(item.url))
						),
				)
			)
				throw new CliError('小说正文索引或插图引用无效', 2);
		}
	}
	const request = {
		requestId: manifest.requestId,
		workId: manifest.workId,
		contentType: manifest.contentType,
		chapters: manifest.chapters.map((c) => ({
			clientId: c.clientId,
			title: c.title,
			...(c.chapterId ? { chapterId: c.chapterId } : {}),
			files: c.files.map(({ name, size }) => ({ name, size })),
		})),
	};
	const fingerprint = digest(
		JSON.stringify({
			request,
			hashes: manifest.chapters.map((c) => c.files.map((f) => f.sha256)),
		}),
	);
	return { manifest, dir, request, fingerprint };
}
async function writeState(path, state) {
	const tmp = `${path}.${process.pid}.tmp`;
	await writeFile(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
	await rename(tmp, path);
}
async function putFile(url, file) {
	let target;
	try {
		target = new URL(url);
	} catch {
		throw new CliError('上传地址无效', 4);
	}
	if (target.protocol !== 'https:')
		throw new CliError('上传地址必须为 HTTPS', 4);
	try {
		const response = await fetch(target, {
			method: 'PUT',
			body: await readFile(file.absolutePath),
			redirect: 'error',
			credentials: 'omit',
			signal: AbortSignal.timeout(120_000),
		});
		if (!response.ok) throw Error();
	} catch {
		throw new CliError('文件上传失败，请恢复任务重试', 4);
	}
}
export async function uploadPrepared(
	prepared,
	{ server, api, put = putFile, onProgress = () => {} },
) {
	const origin = normalizeServer(server),
		statePath = join(prepared.dir, 'upload-state.json');
	let state;
	try {
		state = JSON.parse(await readFile(statePath, 'utf8'));
	} catch (error) {
		if (error.code !== 'ENOENT')
			throw new CliError('恢复状态无效，请检查 upload-state.json', 2);
	}
	if (
		state &&
		(state.server !== origin || state.fingerprint !== prepared.fingerprint)
	)
		throw new CliError('恢复清单或服务地址已变更，请重新 preview 到新目录', 2);
	if (!state) {
		const batch = await retry(
			() =>
				api('/api/admin/upload-batches', {
					method: 'POST',
					body: prepared.request,
				}),
			{ shouldRetry: (e) => e.exitCode === 4 },
		);
		if (!validId(batch?.id)) throw new CliError('服务返回无效批次', 4);
		state = {
			server: origin,
			fingerprint: prepared.fingerprint,
			batchId: batch.id,
			completed: {},
		};
		await writeState(statePath, state);
	}
	let status = await api(
			`/api/admin/upload-batches/${encodeURIComponent(state.batchId)}`,
		),
		refreshedAt = Date.now();
	if (status.status === 'Expired')
		throw new CliError('上传批次已过期，请重新 preview 到新目录', 2);
	if (
		!Array.isArray(status.chapters) ||
		status.chapters.length !== prepared.manifest.chapters.length
	)
		throw new CliError('批次文件清单不匹配', 2);
	const results = [];
	for (const local of prepared.manifest.chapters) {
		const remote = status.chapters.find((c) => c.clientId === local.clientId);
		if (
			!remote ||
			remote.title !== local.title ||
			!Array.isArray(remote.files) ||
			remote.files.length !== local.files.length ||
			local.files.some(
				(f) =>
					!remote.files.some((r) => r.name === f.name && r.size === f.size),
			)
		)
			throw new CliError('批次文件清单不匹配', 2);
		try {
			for (const file of local.files) {
				let target = remote.files.find((f) => f.name === file.name);
				if (target.uploaded) {
					onProgress({
						clientId: local.clientId,
						name: file.name,
						status: 'skipped',
					});
					continue;
				}
				let attempts = 0;
				await retry(
					async () => {
						if (attempts++ > 0 || Date.now() - refreshedAt > 60_000) {
							status = await api(
								`/api/admin/upload-batches/${encodeURIComponent(state.batchId)}`,
							);
							refreshedAt = Date.now();
							if (status.status === 'Expired')
								throw new CliError(
									'上传批次已过期，请重新 preview 到新目录',
									2,
								);
							target = status.chapters
								?.find((c) => c.clientId === local.clientId)
								?.files?.find(
									(f) => f.name === file.name && f.size === file.size,
								);
							if (!target) throw new CliError('批次文件清单不匹配', 2);
						}
						if (target.uploaded) return;
						if (!target.url)
							throw new CliError('文件上传地址缺失，请恢复任务重试', 4);
						await put(target.url, file);
					},
					{ shouldRetry: (e) => !(e instanceof CliError) || e.exitCode === 4 },
				);
				onProgress({
					clientId: local.clientId,
					name: file.name,
					status: 'uploaded',
				});
			}
			const complete = await retry(
				() =>
					api(
						`/api/admin/upload-batches/${encodeURIComponent(state.batchId)}/chapters/${encodeURIComponent(local.clientId)}/complete`,
						{ method: 'POST' },
					),
				{ shouldRetry: (e) => e.exitCode === 4 },
			);
			state.completed[local.clientId] = complete.chapterId;
			await writeState(statePath, state);
			results.push({
				clientId: local.clientId,
				chapterId: complete.chapterId,
				success: true,
			});
		} catch (error) {
			results.push({
				clientId: local.clientId,
				success: false,
				error: error instanceof CliError ? error.message : '上传未完成，请重试',
			});
		}
	}
	return {
		batchId: state.batchId,
		chapters: results,
		success: results.every((r) => r.success),
	};
}
