import { readdir, readFile } from 'node:fs/promises';

const MIGRATIONS_DIR = new URL('../prisma/migrations/', import.meta.url);

export const ANALYTICS_MIGRATIONS = {
  table: '20261108135000_add_work_visit_events',
  indexes: '20261116090000_analytics_visit_indexes',
  partitions: '20261129130000_partition_analytics_event',
  visitColumns: '20261215193000_add_analytics_visit_columns',
} as const;

export const SCHEMA_V2_UPGRADE_MIGRATION = '20261205000000_v2_terminal_schema';

export const listMigrationNames = async (): Promise<Array<string>> => {
  const entries = await readdir(MIGRATIONS_DIR, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .toSorted();
};

export const readMigrationSql = async (name: string): Promise<string> =>
  readFile(new URL(`${name}/migration.sql`, MIGRATIONS_DIR), 'utf8');
