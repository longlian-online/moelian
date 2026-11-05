import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, parseEnv } from 'node:util';
import { spawnSync } from 'node:child_process';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

function executePrisma(args, options) {
	return spawnSync(
		process.execPath,
		[require.resolve('prisma/build/index.js'), ...args],
		{
			...options,
			encoding: 'utf8',
			windowsHide: true,
			maxBuffer: 10 * 1024 * 1024,
		},
	);
}

// 指定文件中的连接是唯一来源，避免终端遗留的 DATABASE_URL 指向其他环境。
export function runDatabaseCommand(
	argv,
	{
		rootDir = projectRoot,
		execute = executePrisma,
		output = { log: console.log, error: console.error },
	} = {},
) {
	let redact = (value) => String(value);
	try {
		const [action, ...options] = argv;
		if (!['status', 'migrate'].includes(action))
			throw new Error('操作必须是 status 或 migrate。');
		const { values } = parseArgs({
			args: options.filter((value) => value !== '--'),
			options: { env: { type: 'string' }, 'config-file': { type: 'string' } },
		});
		if (!['dev', 'sit', 'production'].includes(values.env)) {
			throw new Error(
				'请显式指定 --env dev、--env sit 或 --env production，不使用默认数据库。',
			);
		}
		const envPath = resolve(
			rootDir,
			values['config-file'] || `.env.${values.env}`,
		);
		let config;
		try {
			config = parseEnv(readFileSync(envPath, 'utf8'));
		} catch {
			throw new Error(
				'无法读取私有环境文件，请配置 .env.<环境> 或使用 --config-file 指定文件。',
			);
		}
		const databaseUrl = config.DATABASE_URL?.trim();
		if (!databaseUrl)
			throw new Error(
				'指定的环境文件缺少 DATABASE_URL，不会回退到终端环境变量。',
			);
		const secrets = [databaseUrl];
		redact = (value) =>
			secrets
				.filter(Boolean)
				.sort((a, b) => b.length - a.length)
				.reduce(
					(text, secret) => text.replaceAll(secret, '[已隐藏]'),
					String(value),
				);
		let target;
		try {
			target = new URL(databaseUrl);
		} catch {
			throw new Error('DATABASE_URL 格式无效。');
		}
		if (
			!['postgres:', 'postgresql:'].includes(target.protocol) ||
			!target.hostname ||
			target.pathname.length < 2
		) {
			throw new Error('DATABASE_URL 必须指定 PostgreSQL 主机和数据库名。');
		}
		secrets.push(target.password);
		try {
			secrets.push(decodeURIComponent(target.password));
		} catch {
			/* 非法转义留给 Prisma 检查。 */
		}
		if (config.MIGRATION_ENV && config.MIGRATION_ENV !== values.env) {
			throw new Error(
				'环境文件的 MIGRATION_ENV 与 --env 不一致，请核对目标环境。',
			);
		}
		const schema = resolve(rootDir, 'prisma/schema.prisma');
		const migrations = resolve(rootDir, 'prisma/migrations');
		if (
			!existsSync(schema) ||
			!existsSync(migrations) ||
			!readdirSync(migrations).some((name) =>
				existsSync(resolve(migrations, name, 'migration.sql')),
			)
		) {
			throw new Error(
				'缺少 schema 或迁移文件，请使用待发布版本的完整仓库执行。',
			);
		}
		output.log(
			`目标环境：${values.env}；操作：${action === 'status' ? '查看迁移状态' : '手动执行迁移'}。`,
		);
		const run = (args) => {
			const result = execute(args, {
				cwd: rootDir,
				env: { ...process.env, DATABASE_URL: databaseUrl },
			});
			if (result.stdout) output.log(redact(result.stdout));
			if (result.stderr) output.error(redact(result.stderr));
			if (result.error)
				throw new Error(
					'无法运行本地 Prisma CLI，请先使用项目指定的 Node.js 和 pnpm 安装完整依赖。',
				);
			return result.status ?? 1;
		};
		if (action === 'status')
			return run(['migrate', 'status', '--schema', schema]);
		const preflight = run([
			'db',
			'execute',
			'--schema',
			schema,
			'--file',
			resolve(rootDir, 'script/migration-preflight.sql'),
		]);
		if (preflight !== 0) {
			output.error(
				'迁移前检查失败，未执行后续迁移。请根据 docs/database-migrations.md 检查旧数据。',
			);
			return preflight;
		}
		const status = run(['migrate', 'deploy', '--schema', schema]);
		if (status !== 0)
			output.error(
				'数据库迁移失败，请保留现场并检查迁移记录；不会自动重试或标记成功。',
			);
		return status;
	} catch (error) {
		output.error(redact(error.message));
		return 1;
	}
}

if (
	process.argv[1] &&
	resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	process.exitCode = runDatabaseCommand(process.argv.slice(2));
}
