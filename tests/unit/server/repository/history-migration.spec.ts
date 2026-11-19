import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { PGlite } from '@electric-sql/pglite';

// 仅独立内存 PostgreSQL 验证已有迁移契约，不连接项目数据库。
// Prisma 调用边界由 history.spec.ts 覆盖；这里不冒充 Prisma 引擎集成测试。
const db = new PGlite();
beforeAll(async () => {
  await db.exec(`CREATE TABLE "Reader" (id integer PRIMARY KEY);
    CREATE TABLE "Work" (id integer PRIMARY KEY);
    CREATE TABLE "Chapter" (id integer PRIMARY KEY);
    INSERT INTO "Reader" VALUES (7),(8);
    INSERT INTO "Work" VALUES (1),(2),(3);
    INSERT INTO "Chapter" VALUES (11);`);
  await db.exec(await readFile(new URL('../../../../prisma/migrations/20261120010000_add_reader_history/migration.sql', import.meta.url), 'utf8'));
}, 30000);
afterAll(() => db.close());
test('已有迁移唯一reader/work，更新浏览不清进度，稳定分页与删除隔离', async () => {
  await db.query(`INSERT INTO "ReaderHistory" (reader_id,work_id,chapter_id,position,last_read_at,last_viewed_at)
    VALUES (7,1,11,'{"page":4}','2026-11-10','2026-11-10'),(8,1,NULL,NULL,NULL,'2026-11-10')`);
  await expect(db.query('INSERT INTO "ReaderHistory" (reader_id,work_id) VALUES (7,1)')).rejects.toThrow();
  const before = (await db.query<{ last_read_at: Date }>('SELECT last_read_at FROM "ReaderHistory" WHERE reader_id=7 AND work_id=1')).rows[0].last_read_at;
  await db.query('UPDATE "ReaderHistory" SET last_viewed_at=$1 WHERE reader_id=$2 AND work_id=$3', ['2026-11-11', 7, 1]);
  const progress = (await db.query<{ chapter_id: number; position: { page: number }; last_read_at: Date }>('SELECT chapter_id,position,last_read_at FROM "ReaderHistory" WHERE reader_id=7 AND work_id=1')).rows[0];
  expect(progress.chapter_id).toBe(11);
  expect(progress.position).toEqual({ page: 4 });
  expect(progress.last_read_at).toEqual(before);
  await db.query(`INSERT INTO "ReaderHistory" (reader_id,work_id,last_viewed_at) VALUES (7,2,'2026-11-11'),(7,3,'2026-11-12')`);
  const page = async (offset: number) => (await db.query<{ work_id: number }>(
    'SELECT work_id FROM "ReaderHistory" WHERE reader_id=$1 ORDER BY last_viewed_at DESC,id DESC LIMIT $2 OFFSET $3', [7, 2, offset],
  )).rows.map((row) => row.work_id);
  expect(await page(0)).toEqual([3, 2]);
  expect(await page(2)).toEqual([1]);
  await db.query('DELETE FROM "ReaderHistory" WHERE reader_id=$1 AND work_id=$2', [7, 1]);
  await db.query('DELETE FROM "ReaderHistory" WHERE reader_id=$1 AND work_id=$2', [7, 1]);
  await db.query('DELETE FROM "ReaderHistory" WHERE reader_id=$1', [7]);
  expect((await db.query('SELECT reader_id FROM "ReaderHistory"')).rows).toEqual([{ reader_id: 8 }]);
});
