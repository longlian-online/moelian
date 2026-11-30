import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';

import {
  isForeignKeyError,
  isPrismaKnownRequestError,
  isRecordNotFoundError,
  isUniqueConstraintError,
  Prisma,
} from '../src';
import { listMigrationNames, readMigrationSql } from '../src/migrations';

const EXPECTED_CORE_TABLES = [
  'AnalyticsEvent',
  'Chapter',
  'DeadMessage',
  'Feedback',
  'ReaderClassificationSubmission',
  'ReaderClassificationSubmissionTag',
  'RefreshSession',
  'Resource',
  'Tag',
  'UploadBatch',
  'UploadBatchChapter',
  'User',
  'Work',
  'WorkTags',
  'WorkType',
];

const EXPECTED_PARTITIONS = [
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
];

describe('packages/db migrations replay', () => {
  it('按时间顺序完整回放全部 11 个历史迁移，核心表与 AnalyticsEvent 分区/索引就位', async () => {
    const names = await listMigrationNames();
    expect(names).toHaveLength(11);

    const db = new PGlite();
    try {
      for (const name of names) {
        const sql = await readMigrationSql(name);
        await db.exec(sql);
      }

      const tablesResult = await db.query<{ table_name: string }>(
        `SELECT table_name
         FROM information_schema.tables
         WHERE table_schema = 'public'
         ORDER BY table_name`,
      );
      const tableNames = tablesResult.rows.map((row) => row.table_name);
      for (const expectedTable of EXPECTED_CORE_TABLES) {
        expect(tableNames).toContain(expectedTable);
      }

      const partitionsResult = await db.query<{ name: string }>(
        `SELECT c.relname AS name
         FROM pg_inherits i
         JOIN pg_class c ON c.oid = i.inhrelid
         WHERE i.inhparent = '"AnalyticsEvent"'::regclass
         ORDER BY c.relname`,
      );
      expect(partitionsResult.rows.map((row) => row.name)).toEqual(EXPECTED_PARTITIONS);

      const parentIndexesResult = await db.query<{ count: number }>(
        `SELECT count(*)::integer AS count FROM pg_indexes WHERE tablename = 'AnalyticsEvent'`,
      );
      expect(parentIndexesResult.rows[0]?.count).toBe(9);
    } finally {
      await db.close();
    }
  }, 30000);
});

const createKnownError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('test error', {
    code,
    clientVersion: '7.10.1',
  });

describe('Prisma error guards', () => {
  it('按 Prisma 错误码准确识别唯一约束、记录不存在与外键冲突错误', () => {
    const uniqueErr = createKnownError('P2002');
    const notFoundErr = createKnownError('P2025');
    const fkErr = createKnownError('P2003');
    const otherErr = new Error('plain error');

    expect(isPrismaKnownRequestError(uniqueErr)).toBe(true);
    expect(isPrismaKnownRequestError(otherErr)).toBe(false);

    expect(isUniqueConstraintError(uniqueErr)).toBe(true);
    expect(isUniqueConstraintError(notFoundErr)).toBe(false);

    expect(isRecordNotFoundError(notFoundErr)).toBe(true);
    expect(isRecordNotFoundError(uniqueErr)).toBe(false);

    expect(isForeignKeyError(fkErr)).toBe(true);
    expect(isForeignKeyError(uniqueErr)).toBe(false);
  });
});
