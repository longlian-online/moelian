import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

const db = new PGlite();
beforeAll(async () => {
  await db.exec('CREATE TYPE "Status" AS ENUM (\'Enable\', \'Disable\')');
  await db.exec(readFileSync('prisma/migrations/20261119010000_add_reader_accounts/migration.sql', 'utf8'));
  await db.query('INSERT INTO "Reader" (email, username, password) VALUES ($1, $2, $3)', ['old@example.com', 'existing', 'existing-hash']);
  await db.exec(readFileSync('prisma/migrations/20261123010000_reader_session_version/migration.sql', 'utf8'));
}, 30_000);
afterAll(() => db.close());
test('新迁移为已有读者填充版本 0，保留账号和原密码哈希', async () => {
  const result = await db.query('SELECT username, password, session_version FROM "Reader"');
  expect(result.rows).toEqual([{ username: 'existing', password: 'existing-hash', session_version: 0 }]);
});
test('新增账号默认版本 0，版本不能为 NULL', async () => {
  const result = await db.query('INSERT INTO "Reader" (email, username, password) VALUES ($1, $2, $3) RETURNING session_version', ['new@example.com', 'new', 'new-hash']);
  expect(result.rows).toEqual([{ session_version: 0 }]);
  await expect(db.query('UPDATE "Reader" SET session_version = NULL WHERE username = $1', ['new'])).rejects.toThrow();
});
