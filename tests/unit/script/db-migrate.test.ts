import { afterEach, describe, expect, test, vi } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { runDatabaseCommand } from '../../../script/db-migrate.mjs';

const directories: string[] = [];
const url =
	'postgresql://fixture:private%40password@localhost:5432/fixture?schema=public';
function fixture(content = `MIGRATION_ENV=sit\nDATABASE_URL="${url}"`) {
	const rootDir = mkdtempSync(join(tmpdir(), 'moelian-db-command-'));
	directories.push(rootDir);
	mkdirSync(join(rootDir, 'prisma/migrations/001'), { recursive: true });
	writeFileSync(join(rootDir, 'prisma/schema.prisma'), '');
	writeFileSync(
		join(rootDir, 'prisma/migrations/001/migration.sql'),
		'SELECT 1;',
	);
	writeFileSync(join(rootDir, '.env.sit'), content);
	const execute = vi
		.fn()
		.mockReturnValue({ status: 0, stdout: '', stderr: '' });
	const output = { log: vi.fn(), error: vi.fn() };
	return { rootDir, execute, output };
}
afterEach(() => {
	for (const directory of directories.splice(0))
		rmSync(directory, { recursive: true, force: true });
	vi.unstubAllEnvs();
});

describe('manual migration command', () => {
	test('requires an explicit valid environment before invoking Prisma', () => {
		for (const args of [
			['migrate'],
			['migrate', '--env', 'prod'],
			['reset', '--env', 'sit'],
		]) {
			const context = fixture();
			expect(runDatabaseCommand(args, context)).toBe(1);
			expect(context.execute).not.toHaveBeenCalled();
		}
	});
	test('status only reads migration status using the selected file', () => {
		vi.stubEnv('DATABASE_URL', 'postgresql://wrong:wrong@localhost:1/wrong');
		const context = fixture();
		expect(runDatabaseCommand(['status', '--env', 'sit'], context)).toBe(0);
		expect(context.execute).toHaveBeenCalledOnce();
		expect(context.execute.mock.calls[0][0].slice(0, 2)).toEqual([
			'migrate',
			'status',
		]);
		expect(context.execute.mock.calls[0][1].env.DATABASE_URL).toBe(url);
	});
	test('missing connection never falls back to the terminal environment', () => {
		vi.stubEnv('DATABASE_URL', url);
		const context = fixture('MIGRATION_ENV=sit');
		expect(runDatabaseCommand(['migrate', '--env', 'sit'], context)).toBe(1);
		expect(context.execute).not.toHaveBeenCalled();
	});
	test('rejects mismatched environment, invalid URL, missing file and missing migrations', () => {
		for (const content of [
			'MIGRATION_ENV=production\nDATABASE_URL=' + url,
			'DATABASE_URL=invalid',
			'DATABASE_URL=mysql://localhost/db',
		]) {
			const context = fixture(content);
			expect(runDatabaseCommand(['migrate', '--env', 'sit'], context)).toBe(1);
			expect(context.execute).not.toHaveBeenCalled();
		}
		const context = fixture();
		expect(runDatabaseCommand(['status', '--env', 'production'], context)).toBe(
			1,
		);
		rmSync(join(context.rootDir, 'prisma/migrations'), { recursive: true });
		expect(runDatabaseCommand(['migrate', '--env', 'sit'], context)).toBe(1);
		expect(context.execute).not.toHaveBeenCalled();
	});
	test('preflight failure stops migration and preserves the exit code', () => {
		const context = fixture();
		context.execute.mockReturnValue({
			status: 3,
			stdout: '',
			stderr: 'Legacy Tag data detected',
		});
		expect(runDatabaseCommand(['migrate', '--env', 'sit'], context)).toBe(3);
		expect(context.execute).toHaveBeenCalledOnce();
	});
	test('deploy failure is returned without retry or recovery commands', () => {
		const context = fixture();
		context.execute
			.mockReturnValueOnce({ status: 0 })
			.mockReturnValueOnce({ status: 2 });
		expect(runDatabaseCommand(['migrate', '--env', 'sit'], context)).toBe(2);
		expect(
			context.execute.mock.calls.map((call) => call[0].slice(0, 2)),
		).toEqual([
			['db', 'execute'],
			['migrate', 'deploy'],
		]);
	});
	test('supports private paths with spaces and redacts connection errors', () => {
		const context = fixture();
		const envPath = join(context.rootDir, 'private connection.env');
		writeFileSync(envPath, `MIGRATION_ENV=sit\nDATABASE_URL='${url}'`);
		context.execute.mockReturnValue({
			status: 1,
			stderr: `${url} private@password private%40password`,
		});
		expect(
			runDatabaseCommand(
				['status', '--', '--env', 'sit', '--config-file', envPath],
				context,
			),
		).toBe(1);
		const errors = context.output.error.mock.calls.flat().join('\n');
		expect(errors).not.toContain(url);
		expect(errors).not.toContain('private@password');
		expect(errors).not.toContain('private%40password');
	});
});
