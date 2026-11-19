import { expect, test } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import {
	analyticsMigration,
	analyticsTableMigration,
	analyticsIndexesMigration,
	analyticsPartitionsMigration,
} from '../analyticsMigrations';

test.each([
	{ name: '空表从 1 开始', seeded: false, reserved: false, nextId: '1' },
	{
		name: '保留历史数据并衔接最大 ID',
		seeded: true,
		reserved: false,
		nextId: '201',
	},
	{ name: '不回退已推进的序列', seeded: true, reserved: true, nextId: '501' },
])(
	'月分区迁移：$name',
	async ({ seeded, reserved, nextId }) => {
		const db = new PGlite();
		try {
			await db.exec(await analyticsMigration(analyticsTableMigration));
			await db.exec(await analyticsMigration(analyticsIndexesMigration));
			// 非北京时间会话也应按北京时间自然月建立分区。
			await db.exec("SET TIME ZONE 'America/New_York'");
			if (seeded) {
				await db.exec(`INSERT INTO "AnalyticsEvent"
                (id, event_id, event_type, work_id, chapter_id, reading_attempt_id, reading_session_id, received_at, properties)
                VALUES (200, '00000000-0000-4000-8000-000000000001', 'chapter_view', 1, 11,
                '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003',
                '2026-09-30T23:59:59.999+08:00', '{"source":"historical"}')`);
			}
			if (reserved) {
				await db.exec(`SELECT setval('"AnalyticsEvent_id_seq"', 500, true)`);
			}
			const before = (
				await db.query('SELECT * FROM "AnalyticsEvent" ORDER BY id')
			).rows;
			await db.exec(await analyticsMigration(analyticsPartitionsMigration));
			expect(
				(await db.query('SELECT * FROM "AnalyticsEvent" ORDER BY id')).rows,
			).toEqual(before);

			const partitions = await db.query<{ name: string }>(`
            SELECT c.relname AS name FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
            WHERE i.inhparent = '"AnalyticsEvent"'::regclass ORDER BY c.relname`);
			expect(partitions.rows[0].name).toBe(
				seeded ? 'AnalyticsEvent_202609' : 'AnalyticsEvent_202611',
			);
			expect(partitions.rows.at(-1)?.name).toBe('AnalyticsEvent_202712');
			expect(partitions.rows).toHaveLength(seeded ? 16 : 14);

			const indexes = await db.query<{ count: number }>(`
            SELECT count(*)::integer AS count FROM pg_indexes WHERE tablename = 'AnalyticsEvent'`);
			expect(indexes.rows[0].count).toBe(9);

			const inserted = await db.query<{ id: string; partition: string }>(`
            INSERT INTO "AnalyticsEvent" (event_id, event_type, received_at)
            VALUES ('00000000-0000-4000-8000-000000000004', 'chapter_view', '2027-12-31T23:59:59.999+08:00')
            RETURNING id::text, tableoid::regclass::text AS partition`);
			expect(inserted.rows[0]).toEqual({
				id: nextId,
				partition: '"AnalyticsEvent_202712"',
			});
		} finally {
			await db.close();
		}
	},
	30000,
);
