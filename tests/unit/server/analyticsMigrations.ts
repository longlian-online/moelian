import { readFile } from 'node:fs/promises';

export const analyticsMigration = async (name: string) =>
  readFile(new URL(`../../../prisma/migrations/${name}/migration.sql`, import.meta.url), 'utf8');

export const analyticsTableMigration = '20261108135000_add_work_visit_events';
export const analyticsIndexesMigration = '20261116090000_analytics_visit_indexes';
export const analyticsPartitionsMigration = '20261129130000_partition_analytics_event';
