import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

describe('标签名称唯一约束迁移', () => {
	const db = new PGlite();
	beforeAll(async () => {
		await db.exec(`
			CREATE TABLE "Tag" (
				id SERIAL PRIMARY KEY,
				content TEXT NOT NULL,
				deleted_at TIMESTAMP
			);
			CREATE UNIQUE INDEX "Tag_content_key" ON "Tag"("content");
			INSERT INTO "Tag" (content, deleted_at) VALUES ('历史标签', CURRENT_TIMESTAMP);
		`);
		const migration = await readFile(new URL(
			'../../prisma/migrations/20261123000100_tag_active_name_unique/migration.sql',
			import.meta.url,
		), 'utf8');
		await db.exec(migration);
	});
	afterAll(() => db.close());

	test('保留存量软删除记录并允许新建同名标签', async () => {
		await db.query('INSERT INTO "Tag" (content) VALUES ($1)', ['历史标签']);
		const { rows } = await db.query<{ total: number; active: number }>(`
			SELECT COUNT(*)::int AS total,
				COUNT(*) FILTER (WHERE deleted_at IS NULL)::int AS active
			FROM "Tag" WHERE content = '历史标签'
		`);
		expect(rows).toEqual([{ total: 2, active: 1 }]);
	});

	test('允许多次删除后重新使用同一名称', async () => {
		await db.exec(`
			INSERT INTO "Tag" (content) VALUES ('重复使用');
			UPDATE "Tag" SET deleted_at = CURRENT_TIMESTAMP WHERE content = '重复使用';
			INSERT INTO "Tag" (content) VALUES ('重复使用');
			UPDATE "Tag" SET deleted_at = CURRENT_TIMESTAMP WHERE content = '重复使用';
			INSERT INTO "Tag" (content) VALUES ('重复使用');
		`);
		const { rows } = await db.query('SELECT id FROM "Tag" WHERE content = $1', ['重复使用']);
		expect(rows).toHaveLength(3);
	});

	test('允许将其他标签改名为已删除的名称', async () => {
		await db.exec(`
			INSERT INTO "Tag" (content, deleted_at) VALUES ('可重用', CURRENT_TIMESTAMP);
			INSERT INTO "Tag" (content) VALUES ('待改名');
			UPDATE "Tag" SET content = '可重用' WHERE content = '待改名';
		`);
		const { rows } = await db.query('SELECT id FROM "Tag" WHERE content = $1', ['可重用']);
		expect(rows).toHaveLength(2);
	});

	test('仍然拒绝创建和改名为未删除的同名标签', async () => {
		await db.exec(`INSERT INTO "Tag" (content) VALUES ('已占用'), ('另一个');`);
		await expect(db.query('INSERT INTO "Tag" (content) VALUES ($1)', ['已占用']))
			.rejects.toMatchObject({ code: '23505' });
		await expect(db.query('UPDATE "Tag" SET content = $1 WHERE content = $2', ['已占用', '另一个']))
			.rejects.toMatchObject({ code: '23505' });
	});
});
