import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { rm } from 'node:fs/promises';
import {
	CliError,
	parseArgs,
	normalizeServer,
	readCredentials,
	saveCredentials,
	createApi,
	loadPrepared,
	uploadPrepared,
} from './core.mjs';
import { prepareImport } from './prepare.mjs';

export async function login(
	{ server, username, password, config },
	fetchImpl = fetch,
) {
	const origin = normalizeServer(server);
	if (
		typeof username !== 'string' ||
		!username ||
		username.length > 16 ||
		typeof password !== 'string' ||
		!password ||
		password.length > 32
	)
		throw new CliError('用户名需要 1 至 16 字符，密码需要 1 至 32 字符', 2);
	let response;
	try {
		response = await fetchImpl(`${origin}/api/session`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ username, password }),
			redirect: 'error',
			signal: AbortSignal.timeout(30_000),
		});
	} catch {
		throw new CliError('无法连接登录服务', 4);
	}
	if (!response.ok)
		throw new CliError(`登录失败（HTTP ${response.status}）`, 3);
	let result;
	try {
		result = await response.json();
	} catch {
		throw new CliError('登录服务返回无效响应', 4);
	}
	if (result.code !== 0)
		throw new CliError('登录失败，请检查账号、密码及账号状态', 3);
	if (result.data?.role !== 'SuperAdmin')
		throw new CliError('CLI 上传仅允许管理员使用', 3);
	const headers = response.headers.getSetCookie();
	const cookies = headers
		.map((h) => h.split(';', 1)[0])
		.filter((h) => /^nuxt-session(?:\.\d+)?=.+$/.test(h));
	if (!cookies.length) throw new CliError('登录响应没有会话 Cookie', 3);
	await saveCredentials(config, { server: origin, cookie: cookies.join('; ') });
	return {
		loggedIn: true,
		server: origin,
		user: {
			id: result.data.id,
			nickname: result.data.nickname,
			role: result.data.role,
		},
	};
}
function numberOption(options, name, fallback) {
	const value = options[name] ?? fallback;
	if (
		value === undefined ||
		!/^\d+$/.test(String(value)) ||
		!Number.isSafeInteger(Number(value)) ||
		Number(value) < 1
	)
		throw new CliError(`--${name} 必须是正整数`, 2);
	return Number(value);
}
async function passwordFromStdin(stream) {
	if (stream.isTTY)
		throw new CliError('请通过标准输入提供密码；不要把密码放进命令参数', 2);
	let password = '';
	for await (const chunk of stream) {
		password += chunk.toString();
		if (password.length > 128) throw new CliError('密码输入过长', 2);
	}
	return password.replace(/\r?\n$/, '');
}
export async function run(
	args,
	{ stdin = process.stdin, fetchImpl = fetch, onProgress = () => {} } = {},
) {
	const { command, options } = parseArgs(args);
	if (command === 'help' || options.help)
		return {
			commands: [
				'login',
				'logout',
				'status',
				'works',
				'tags',
				'tag-create',
				'work-tags-add',
				'chapters',
				'preview',
				'upload',
				'publish-all',
			],
			usage: 'pnpm cli <command> [--option value]',
			notes: [
				'login --server https://站点 --username 账号 --password-stdin',
				'preview --type manga|novel --work-id ID --input 路径 [--input 路径] --output 新目录 [--title 漫画标题]',
				'upload --manifest 准备目录/manifest.json（同一命令恢复）',
				'publish-all --work-id ID（仅当前作品已就绪章节）',
				'works --title 作品标题',
				'tags（列出标签名称和 ID）',
				'tag-create --name 标签名称',
				'work-tags-add --work-id ID --tag-id ID [--tag-id ID]（保留已有标签）',
			],
			exitCodes: {
				0: '成功',
				1: '业务或本地处理失败',
				2: '参数或清单错误',
				3: '登录或权限错误',
				4: '网络错误',
				5: '部分章节失败',
			},
		};
	const config = resolve(
		options.config ??
			process.env.MOELIAN_CLI_CONFIG ??
			join(homedir(), '.config', 'moelian', 'credentials.json'),
	);
	if (command === 'login') {
		if (!options['password-stdin'] || !options.server)
			throw new CliError(
				'login 需要 --server、--username 和 --password-stdin',
				2,
			);
		return login(
			{
				server: options.server,
				username: options.username,
				password: await passwordFromStdin(stdin),
				config,
			},
			fetchImpl,
		);
	}
	if (command === 'preview')
		return prepareImport({
			type: options.type,
			workId: numberOption(options, 'work-id'),
			inputs: options.input?.map((p) => resolve(p)),
			output: options.output,
			title: options.title,
			onProgress,
		});
	if (
		![
			'logout',
			'status',
			'works',
			'tags',
			'tag-create',
			'work-tags-add',
			'chapters',
			'upload',
			'publish-all',
		].includes(command)
	)
		throw new CliError('未知命令，请执行 help', 2);
	if (command === 'logout') {
		let remoteLogout = false;
		try {
			const credentials = await readCredentials(config);
			await createApi(credentials, fetchImpl)('/api/session', {
				method: 'DELETE',
			});
			remoteLogout = true;
		} catch {
			/* Always remove local credentials, including expired sessions. */
		}
		await rm(config, { force: true });
		return { loggedIn: false, remoteLogout };
	}
	const credentials = await readCredentials(config);
	if (options.server && normalizeServer(options.server) !== credentials.server)
		throw new CliError(
			'服务地址与登录记录不匹配，请使用独立 --config 重新登录',
			3,
		);
	const api = createApi(credentials, fetchImpl);
	if (command === 'status') {
		await api('/api/admin/work?page=1&limit=1');
		return { loggedIn: true, server: credentials.server };
	}
	if (command === 'tags') return api('/api/admin/tag/all');
	if (command === 'tag-create') {
		const content = options.name?.trim();
		if (!content) throw new CliError('tag-create 需要 --name', 2);
		await api('/api/admin/tag', { method: 'POST', body: { content } });
		return { content };
	}
	if (command === 'work-tags-add') {
		const workId = numberOption(options, 'work-id');
		if (!options['tag-id']?.length)
			throw new CliError('work-tags-add 需要至少一个 --tag-id', 2);
		const tagIds = [
			...new Set(
				options['tag-id'].map((value) =>
					numberOption({ 'tag-id': value }, 'tag-id'),
				),
			),
		];
		return api(`/api/admin/work/${workId}/tags`, {
			method: 'POST',
			body: { tag_ids: tagIds },
		});
	}
	if (command === 'works' || command === 'chapters') {
		const page = numberOption(options, 'page', 1),
			limit = numberOption(options, 'limit', 100);
		if (limit > 100) throw new CliError('--limit 最大为 100', 2);
		const params = new URLSearchParams({
			page: String(page),
			limit: String(limit),
		});
		if (command === 'chapters')
			params.set('workId', String(numberOption(options, 'work-id')));
		else if (options.title?.trim()) params.set('title', options.title.trim());
		return api(
			`/api/admin/${command === 'works' ? 'work' : 'chapter'}?${params}`,
		);
	}
	if (command === 'publish-all')
		return api(
			`/api/admin/work/${numberOption(options, 'work-id')}/publish-all`,
			{ method: 'POST' },
		);
	if (!options.manifest) throw new CliError('upload 需要 --manifest', 2);
	const prepared = await loadPrepared(options.manifest);
	return uploadPrepared(prepared, {
		server: credentials.server,
		api,
		onProgress,
	});
}
