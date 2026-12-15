import { PGlite } from '@electric-sql/pglite';
import { expect, test } from 'vitest';

import { ANALYTICS_MIGRATIONS, readMigrationSql } from '../src/migrations';

const setupBaseTable = async (db: PGlite) => {
  await db.exec(await readMigrationSql(ANALYTICS_MIGRATIONS.table));
  await db.exec(await readMigrationSql(ANALYTICS_MIGRATIONS.indexes));
};

test.each([
  { name: '空表迁移后自增序列从 1 开始', seeded: false, reserved: false, nextId: '1' },
  { name: '保留历史数据并按月路由、序列保持连续', seeded: true, reserved: false, nextId: '3' },
  { name: '不回退已推进的自增序列', seeded: true, reserved: true, nextId: '501' },
])(
  '月分区迁移：$name',
  async ({ seeded, reserved, nextId }) => {
    const db = new PGlite();
    try {
      await setupBaseTable(db);
      // 非北京时间会话下，静态带时区分区边界也应严格按北京时间路由。
      await db.exec("SET TIME ZONE 'America/New_York'");

      if (seeded) {
        await db.query(
          `INSERT INTO "AnalyticsEvent" (event_id, event_type, work_id, chapter_id, received_at, properties)
         VALUES ($1, 'chapter_view', 1, 11, '2026-11-10T12:00:00+08:00', '{"source":"legacy-1"}'),
                ($2, 'work_detail_view', 1, NULL, '2026-12-01T00:00:00+08:00', '{"source":"legacy-2"}')`,
          ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002'],
        );
      }
      if (reserved) {
        await db.exec(`SELECT setval('"AnalyticsEvent_id_seq"', 500, true)`);
      }

      const beforeRows = (await db.query('SELECT * FROM "AnalyticsEvent" ORDER BY id')).rows;
      await db.exec(await readMigrationSql(ANALYTICS_MIGRATIONS.partitions));

      const afterRows = (await db.query('SELECT * FROM "AnalyticsEvent" ORDER BY id')).rows;
      expect(afterRows).toEqual(beforeRows);

      const migratedPartitions = await db.query<{ partition: string }>(
        'SELECT tableoid::regclass::text AS partition FROM "AnalyticsEvent" ORDER BY id',
      );
      expect(migratedPartitions.rows.map((row) => row.partition)).toEqual(
        seeded ? ['"AnalyticsEvent_202611"', '"AnalyticsEvent_202612"'] : [],
      );

      const partitions = (
        await db.query<{ name: string }>(
          `SELECT c.relname AS name
         FROM pg_inherits i
         JOIN pg_class c ON c.oid = i.inhrelid
         WHERE i.inhparent = '"AnalyticsEvent"'::regclass
         ORDER BY c.relname`,
        )
      ).rows.map((row) => row.name);
      expect(partitions).toEqual([
        'AnalyticsEvent_202611',
        'AnalyticsEvent_202612',
        'AnalyticsEvent_202701',
        'AnalyticsEvent_202702',
        'AnalyticsEvent_202703',
        'AnalyticsEvent_202704',
        'AnalyticsEvent_202705',
        'AnalyticsEvent_202706',
        'AnalyticsEvent_202707',
        'AnalyticsEvent_202708',
        'AnalyticsEvent_202709',
        'AnalyticsEvent_202710',
        'AnalyticsEvent_202711',
        'AnalyticsEvent_202712',
        'AnalyticsEvent_default',
      ]);

      const parentIndexes = (
        await db.query<{ count: number }>(
          `SELECT count(*)::integer AS count FROM pg_indexes WHERE tablename = 'AnalyticsEvent'`,
        )
      ).rows[0]?.count;
      expect(parentIndexes).toBe(9);

      const inserted = (
        await db.query<{ id: string; partition: string }>(
          `INSERT INTO "AnalyticsEvent" (event_id, event_type, received_at)
         VALUES ('00000000-0000-4000-8000-000000000003', 'chapter_view', '2026-12-15T00:00:00+08:00')
         RETURNING id::text, tableoid::regclass::text AS partition`,
        )
      ).rows[0];
      expect(inserted).toEqual({
        id: nextId,
        partition: '"AnalyticsEvent_202612"',
      });
    } finally {
      await db.close();
    }
  },
  30000,
);

test('按北京时间月界与 DEFAULT 分区路由，复合主键约束生效', async () => {
  const db = new PGlite();
  try {
    await setupBaseTable(db);
    await db.exec(await readMigrationSql(ANALYTICS_MIGRATIONS.partitions));

    const routed = await db.query<{ partition: string }>(
      `INSERT INTO "AnalyticsEvent" (event_id, event_type, received_at)
       VALUES
         ('00000000-0000-4000-8000-000000000011', 'chapter_view', '2026-11-30T23:59:59.999+08:00'),
         ('00000000-0000-4000-8000-000000000012', 'chapter_view', '2026-12-01T00:00:00+08:00'),
         ('00000000-0000-4000-8000-000000000013', 'chapter_view', '2027-01-01T00:00:00+08:00'),
         ('00000000-0000-4000-8000-000000000014', 'chapter_view', '2028-01-01T00:00:00+08:00')
       RETURNING tableoid::regclass::text AS partition`,
    );
    expect(routed.rows.map((row) => row.partition)).toEqual([
      '"AnalyticsEvent_202611"',
      '"AnalyticsEvent_202612"',
      '"AnalyticsEvent_202701"',
      '"AnalyticsEvent_default"',
    ]);

    await db.query(
      `INSERT INTO "AnalyticsEvent" (id, event_id, event_type, received_at)
       VALUES (999, '00000000-0000-4000-8000-000000000021', 'chapter_view', '2027-02-01T00:00:00+08:00')`,
    );
    await expect(
      db.query(
        `INSERT INTO "AnalyticsEvent" (id, event_id, event_type, received_at)
         VALUES (999, '00000000-0000-4000-8000-000000000022', 'chapter_view', '2027-02-01T00:00:00+08:00')`,
      ),
    ).rejects.toThrow('duplicate key value violates unique constraint');
  } finally {
    await db.close();
  }
}, 30000);

test('新增 visit_id / visitor_id 列与复合索引不破坏 15 个子分区且自动级联至父子表', async () => {
  const db = new PGlite();
  try {
    await setupBaseTable(db);
    await db.exec(await readMigrationSql(ANALYTICS_MIGRATIONS.partitions));
    await db.query(
      `INSERT INTO "AnalyticsEvent" (event_id, event_type, work_id, received_at)
       VALUES ('00000000-0000-4000-8000-000000000031', 'work_detail_view', 1, '2026-12-15T12:00:00+08:00')`,
    );

    await db.exec(await readMigrationSql(ANALYTICS_MIGRATIONS.visitColumns));

    const partitions = (
      await db.query<{ name: string }>(
        `SELECT c.relname AS name
         FROM pg_inherits i
         JOIN pg_class c ON c.oid = i.inhrelid
         WHERE i.inhparent = '"AnalyticsEvent"'::regclass
         ORDER BY c.relname`,
      )
    ).rows.map((row) => row.name);
    expect(partitions).toHaveLength(15);
    expect(partitions).toContain('AnalyticsEvent_202611');
    expect(partitions).toContain('AnalyticsEvent_202712');
    expect(partitions).toContain('AnalyticsEvent_default');

    const parentIndexes = (
      await db.query<{ indexname: string }>(
        `SELECT indexname FROM pg_indexes WHERE tablename = 'AnalyticsEvent' ORDER BY indexname`,
      )
    ).rows.map((row) => row.indexname);
    expect(parentIndexes).toHaveLength(11);
    expect(parentIndexes).toContain('AnalyticsEvent_visit_id_received_at_idx');
    expect(parentIndexes).toContain('AnalyticsEvent_visitor_id_received_at_idx');

    const childVisitIndexes = (
      await db.query<{ count: number }>(
        `SELECT count(*)::integer AS count
         FROM pg_indexes
         WHERE tablename LIKE 'AnalyticsEvent_%'
           AND (indexdef LIKE '%(visit_id, received_at)%' OR indexdef LIKE '%(visitor_id, received_at)%')`,
      )
    ).rows[0]?.count;
    expect(childVisitIndexes).toBe(30);

    const legacyRow = (
      await db.query<{ visit_id: string | null; visitor_id: string | null }>(
        `SELECT visit_id, visitor_id FROM "AnalyticsEvent" WHERE event_id = '00000000-0000-4000-8000-000000000031'`,
      )
    ).rows[0];
    expect(legacyRow).toEqual({ visit_id: null, visitor_id: null });

    const inserted = (
      await db.query<{
        partition: string;
        visit_id: string | null;
        visitor_id: string | null;
      }>(
        `INSERT INTO "AnalyticsEvent" (event_id, event_type, visit_id, visitor_id, received_at)
         VALUES (
           '00000000-0000-4000-8000-000000000032',
           'moelian.list_view',
           '00000000-0000-7000-8000-000000000041',
           '00000000-0000-7000-8000-000000000042',
           '2026-12-15T12:05:00+08:00'
         )
         RETURNING tableoid::regclass::text AS partition, visit_id, visitor_id`,
      )
    ).rows[0];
    expect(inserted).toEqual({
      partition: '"AnalyticsEvent_202612"',
      visit_id: '00000000-0000-7000-8000-000000000041',
      visitor_id: '00000000-0000-7000-8000-000000000042',
    });
  } finally {
    await db.close();
  }
}, 30000);
