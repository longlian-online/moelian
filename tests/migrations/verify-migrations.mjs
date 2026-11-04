import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { PrismaClient } from '../../node_modules/_db/index.js';

const require = createRequire(import.meta.url);
const migrationPackage = JSON.parse(
	readFileSync(new URL('../../devops/migration/package.json', import.meta.url)),
);
assert.equal(
	migrationPackage.dependencies.prisma,
	require('prisma/package.json').version,
	'Update the migration package and its lockfile when upgrading the application Prisma CLI',
);

const baseUrl = new URL(process.env.MIGRATION_TEST_DATABASE_URL || '');
assert.equal(
	baseUrl.pathname,
	'/moelian_migration_test',
	'Use only the dedicated disposable test database',
);
assert.ok(
	process.env.MIGRATION_TEST_IMAGE,
	'Build and select a migration test image',
);
assert.ok(
	process.env.MIGRATION_TEST_RUNTIME_IMAGE,
	'Build and select a runtime test image',
);
assert.ok(
	process.env.MIGRATION_TEST_NETWORK,
	'Select the disposable Docker network',
);
assert.ok(
	process.env.MIGRATION_TEST_CONTAINER_HOST,
	'Select the disposable database container',
);
const legacyMigration = '20260309170938_v1_1_0';
const admin = new PrismaClient({ datasources: { db: { url: baseUrl.href } } });

function cli(url, ...args) {
	const result = spawnSync(
		process.execPath,
		['node_modules/prisma/build/index.js', ...args],
		{
			env: { ...process.env, DATABASE_URL: url },
			encoding: 'utf8',
			timeout: 60000,
		},
	);
	assert.equal(result.status, 0, result.stdout + result.stderr);
	return result;
}

function migrate(url, success = true) {
	const containerUrl = new URL(url);
	containerUrl.host = process.env.MIGRATION_TEST_CONTAINER_HOST;
	const result = spawnSync(
		'docker',
		[
			'run',
			'--rm',
			'--network',
			process.env.MIGRATION_TEST_NETWORK,
			'-e',
			`DATABASE_URL=${containerUrl.href}`,
			process.env.MIGRATION_TEST_IMAGE,
		],
		{
			encoding: 'utf8',
			timeout: 120000,
		},
	);
	if (success) assert.equal(result.status, 0, result.stdout + result.stderr);
	else assert.notEqual(result.status, 0, 'Expected migration to stop');
	return result;
}

async function database(name, run) {
	const dbName = `moelian_migration_test_${name}_${process.pid}`;
	assert.match(dbName, /^moelian_migration_test_[a-z_]+_[0-9]+$/);
	await admin.$executeRawUnsafe(`CREATE DATABASE "${dbName}"`);
	const url = new URL(baseUrl);
	url.pathname = `/${dbName}`;
	const db = new PrismaClient({ datasources: { db: { url: url.href } } });
	try {
		await run(db, url.href);
	} finally {
		await db.$disconnect();
		await admin.$executeRawUnsafe(`DROP DATABASE "${dbName}" WITH (FORCE)`);
	}
}

function legacy(url) {
	for (const migration of [
		'20251013100358_v0_0_1',
		'20251213092047_add_chapter_priorty',
	]) {
		cli(
			url,
			'db',
			'execute',
			'--file',
			`prisma/migrations/${migration}/migration.sql`,
			'--schema',
			'prisma/schema.prisma',
		);
		cli(url, 'migrate', 'resolve', '--applied', migration);
	}
}

async function matchesSchema(url) {
	cli(
		url,
		'migrate',
		'diff',
		'--from-url',
		url,
		'--to-schema-datamodel',
		'prisma/schema.prisma',
		'--exit-code',
	);
}

test('database migrations', async (t) => {
	try {
		await t.test('runtime image serves healthy API after migration', () =>
			database('runtime', async (db, url) => {
				migrate(url);
				const containerUrl = new URL(url);
				containerUrl.host = process.env.MIGRATION_TEST_CONTAINER_HOST;
				const name = `moelian-runtime-test-${process.pid}`;
				const started = spawnSync(
					'docker',
					[
						'run',
						'-d',
						'--name',
						name,
						'--network',
						process.env.MIGRATION_TEST_NETWORK,
						'-e',
						`DATABASE_URL=${containerUrl.href}`,
						'-e',
						'NODE_ENV=production',
						process.env.MIGRATION_TEST_RUNTIME_IMAGE,
					],
					{ encoding: 'utf8' },
				);
				assert.equal(started.status, 0, started.stdout + started.stderr);
				try {
					let lastResult;
					for (let attempt = 0; attempt < 30; attempt++) {
						lastResult = spawnSync(
							'docker',
							[
								'exec',
								name,
								'node',
								'-e',
								"fetch('http://127.0.0.1:3000/api/health', {signal: AbortSignal.timeout(4000)}).then(async r => {if (r.status !== 200 || (await r.json()).status !== 'ok') process.exit(1)}).catch(() => process.exit(1))",
							],
							{ encoding: 'utf8', timeout: 10000 },
						);
						if (lastResult.status === 0) return;
						await new Promise((resolve) => setTimeout(resolve, 1000));
					}
					const logs = spawnSync('docker', ['logs', '--tail', '40', name], {
						encoding: 'utf8',
					});
					assert.fail(
						`Runtime health check failed: ${lastResult?.stderr}\n${logs.stdout}\n${logs.stderr}`,
					);
				} finally {
					spawnSync('docker', ['rm', '-f', name]);
				}
			}),
		);
		await t.test('fresh database and repeat deployment', () =>
			database('fresh', async (db, url) => {
				migrate(url);
				migrate(url);
				assert.equal(await db.tag.count(), 0);
				assert.equal(
					(
						await db.$queryRaw`SELECT * FROM "_prisma_migrations" WHERE finished_at IS NOT NULL`
					).length,
					3,
				);
				await matchesSchema(url);
			}),
		);

		await t.test('empty legacy database upgrade', () =>
			database('legacy_empty', async (db, url) => {
				legacy(url);
				migrate(url);
				await matchesSchema(url);
			}),
		);

		await t.test('repair transaction rolls back on failure', () =>
			database('repair_failure', async (db, url) => {
				legacy(url);
				await db.$executeRawUnsafe(
					`INSERT INTO "Tag" (label) VALUES ('Preserve me')`,
				);
				// 制造事务中后段的索引名冲突，验证前面的改表、数据转换一并回滚。
				await db.$executeRawUnsafe(
					`CREATE INDEX "Tag_content_key" ON "Work" (title)`,
				);
				const result = spawnSync(
					process.execPath,
					[
						'node_modules/prisma/build/index.js',
						'db',
						'execute',
						'--file',
						'prisma/operations/repair-legacy-tags.sql',
						'--schema',
						'prisma/schema.prisma',
					],
					{
						env: { ...process.env, DATABASE_URL: url },
						encoding: 'utf8',
						timeout: 60000,
					},
				);
				assert.notEqual(result.status, 0);
				assert.equal(
					(await db.$queryRaw`SELECT label FROM "Tag"`)[0].label,
					'Preserve me',
				);
				assert.equal(
					(
						await db.$queryRaw`SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'Tag' AND column_name = 'content'`
					).length,
					0,
				);
				assert.equal(
					(
						await db.$queryRaw`SELECT to_regclass('"WorkTags"')::text AS name`
					)[0].name,
					null,
				);
			}),
		);

		await t.test('legacy data guard and association-preserving repair', () =>
			database('legacy_data', async (db, url) => {
				legacy(url);
				await db.$executeRawUnsafe(`INSERT INTO "Work" (biz_no, title, content_type, author, description, length_type)
                VALUES ('fixture-1', 'Work 1', 'Novel', 'Author', '', 'Short'),
                       ('fixture-2', 'Work 2', 'Novel', 'Author', '', 'Short')`);
				await db.$executeRawUnsafe(
					`INSERT INTO "Tag" (label, work_id) VALUES ('Shared', 1), ('Shared', 2), ('Shared', 1), ('Solo', NULL)`,
				);
				const blocked = migrate(url, false);
				assert.match(
					blocked.stdout + blocked.stderr,
					/Legacy Tag data detected/,
				);
				assert.equal(
					Number(
						(
							await db.$queryRaw`SELECT COUNT(*) FROM "Tag" WHERE label = 'Shared'`
						)[0].count,
					),
					3,
				);
				assert.equal(
					(
						await db.$queryRaw`SELECT * FROM "_prisma_migrations" WHERE migration_name = ${legacyMigration}`
					).length,
					0,
				);

				cli(
					url,
					'db',
					'execute',
					'--file',
					'prisma/operations/repair-legacy-tags.sql',
					'--schema',
					'prisma/schema.prisma',
				);
				cli(url, 'migrate', 'resolve', '--applied', legacyMigration);
				migrate(url);
				migrate(url);
				assert.deepEqual(
					(await db.tag.findMany({ orderBy: { id: 'asc' } })).map((t) => [
						t.id,
						t.content,
					]),
					[
						[1, 'Shared'],
						[4, 'Solo'],
					],
				);
				assert.deepEqual(
					(await db.workTags.findMany({ orderBy: { work_id: 'asc' } })).map(
						(t) => [t.work_id, t.tag_id],
					),
					[
						[1, 1],
						[2, 1],
					],
				);
				await matchesSchema(url);
				// 修复脚本不能误用于已经转换的库。
				const repeat = spawnSync(
					process.execPath,
					[
						'node_modules/prisma/build/index.js',
						'db',
						'execute',
						'--file',
						'prisma/operations/repair-legacy-tags.sql',
						'--schema',
						'prisma/schema.prisma',
					],
					{
						env: { ...process.env, DATABASE_URL: url },
						encoding: 'utf8',
					},
				);
				assert.notEqual(repeat.status, 0);
				assert.equal(await db.workTags.count(), 2);
			}),
		);
	} finally {
		await admin.$disconnect();
	}
});
