import { PGlite } from '@electric-sql/pglite';
import { createPgConfig } from '@electric-sql/pglite/node-postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { DbClient } from '../src/client.ts';
import { createPrismaClient } from '../src/client.ts';
import {
  ContentType,
  LengthType,
  PublishStatus,
  ResourceStatus,
  ResourceType,
} from '../src/contract.ts';
import {
  getDbErrorCode,
  isCheckConstraintError,
  isRecordNotFoundError,
  isUniqueConstraintError,
} from '../src/errors.ts';
import { notDeleted, WORK_PUBLIC_FIELDS } from '../src/fragments.ts';
import { applyMigrationsToPglite } from '../src/migrations.ts';
import {
  EMPTY_SQL,
  joinSql,
  pgDateParam,
  pgIntArrayParam,
  pgTextArrayParam,
  sqlFragment,
} from '../src/raw-helpers.ts';

const patchPgliteParse = (pgConfig: ReturnType<typeof createPgConfig>): void => {
  const originalParse = pgConfig.connection.parse.bind(pgConfig.connection);
  pgConfig.connection.parse = (query: unknown) => {
    if (query && typeof query === 'object') {
      const types: unknown = Reflect.get(query, 'types');
      if (types !== undefined && !Array.isArray(types)) {
        return originalParse({ ...query, types: undefined });
      }
    }
    return originalParse(query);
  };
};

describe('@moelian/db Prisma 8 运行时与共享辅助', () => {
  let pg: PGlite;
  let db: DbClient;
  const runtimeWarnings: Array<unknown> = [];

  beforeAll(async () => {
    pg = new PGlite();
    await applyMigrationsToPglite(pg);

    const pgConfig = createPgConfig(pg);
    patchPgliteParse(pgConfig);
    db = createPrismaClient(
      {
        host: pgConfig.host,
        port: pgConfig.port,
        user: pgConfig.user,
        password: pgConfig.password,
        database: pgConfig.database,
        max: 1,
        // @ts-expect-error -- PGlite createPgConfig 注入的虚拟连接不在 @types/pg 公开类型内
        connection: pgConfig.connection,
      },
      {
        log: {
          info: () => {},
          warn: (event) => {
            runtimeWarnings.push(event);
          },
          error: () => {},
        },
      },
    );
  });

  afterAll(async () => {
    await db.close();
    await db.close();
    await pg.close();
  });

  it('notDeleted 与 WORK_PUBLIC_FIELDS 正确过滤软删记录并排除内部检索派生列', async () => {
    const active = await db.orm.public.Work.create({
      title: '活跃作品',
      content_type: ContentType.Manga,
      length_type: LengthType.Short,
      author: '作者A',
      status: PublishStatus.Published,
      search_title_compact: '活跃作品',
    });
    await db.orm.public.Work.create({
      title: '已删作品',
      content_type: ContentType.Novel,
      length_type: LengthType.Medium,
      author: '作者B',
      status: PublishStatus.Draft,
      deleted_at: new Date(),
    });

    const rows = await db.orm.public.Work.with(notDeleted)
      .select(...WORK_PUBLIC_FIELDS)
      .all();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id).toBe(active.id);
    expect('search_title_compact' in (rows[0] ?? {})).toBe(false);
  });

  it('raw SQL 片段与参数辅助支持嵌套拼接、空片段、Date 与数组绑定', async () => {
    const statusClause = sqlFragment`AND w."status" = ${PublishStatus.Published}::"PublishStatus"`;
    const extraClause = EMPTY_SQL;
    const predicates = joinSql(
      [
        sqlFragment`w."title" = ANY(${pgTextArrayParam(['活跃作品', '其他'])})`,
        sqlFragment`w."created_at" >= ${pgDateParam(new Date('2020-01-01T00:00:00.000Z'))}`,
        sqlFragment`w."id" = ANY(${pgIntArrayParam([1, 2, 3])})`,
      ],
      ' AND ',
    );

    const plan = db.raw.sql`
      SELECT w."id", w."title"
      FROM "Work" w
      WHERE ${predicates}
        ${statusClause}
        ${extraClause}
    `
      .returnsRow({
        id: db.sql.public.Work.columns.id,
        title: db.sql.public.Work.columns.title,
      })
      .build();

    const rows = await db.query(plan);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.title).toBe('活跃作品');
  });

  it('错误守卫精确识别唯一约束、CHECK 约束与 RUNTIME.NO_ROWS', async () => {
    let uniqueErr: unknown;
    try {
      await db.orm.public.Work.create({
        title: '活跃作品',
        content_type: ContentType.Manga,
        length_type: LengthType.Short,
        author: '作者C',
      });
    } catch (error) {
      uniqueErr = error;
    }
    expect(isUniqueConstraintError(uniqueErr)).toBe(true);
    expect(isUniqueConstraintError(uniqueErr, 'Work_title_active_key')).toBe(true);
    expect(isUniqueConstraintError(uniqueErr, 'other_key')).toBe(false);
    expect(getDbErrorCode(uniqueErr)).toBe('23505');

    let checkErr: unknown;
    try {
      await db.orm.public.Resource.create({
        key: 'covers/invalid.webp',
        type: ResourceType.Cover,
        status: ResourceStatus.Active,
        size: -1n,
      });
    } catch (error) {
      checkErr = error;
    }
    expect(isCheckConstraintError(checkErr, 'Resource_size_non_negative_check')).toBe(true);
    expect(getDbErrorCode(checkErr)).toBe('23514');

    let notFoundErr: unknown;
    try {
      await db.orm.public.Work.where({ id: 999_999 }).firstOrThrow();
    } catch (error) {
      notFoundErr = error;
    }
    expect(isRecordNotFoundError(notFoundErr)).toBe(true);
    expect(getDbErrorCode(notFoundErr)).toBe('RUNTIME.NO_ROWS');
    expect(runtimeWarnings).toEqual([]);
  });

  it('默认启用 verifyContractSignature onFirstUse：缺签名时仅告警而不阻断查询', async () => {
    const unsignedPg = new PGlite();
    const warnings: Array<unknown> = [];
    await applyMigrationsToPglite(unsignedPg, { sign: false });
    const unsignedPgConfig = createPgConfig(unsignedPg);
    patchPgliteParse(unsignedPgConfig);
    const unsignedDb = createPrismaClient(
      {
        host: unsignedPgConfig.host,
        port: unsignedPgConfig.port,
        user: unsignedPgConfig.user,
        password: unsignedPgConfig.password,
        database: unsignedPgConfig.database,
        max: 1,
        // @ts-expect-error -- PGlite createPgConfig 注入的虚拟连接构造器不在 @types/pg 公开类型内
        connection: unsignedPgConfig.connection,
      },
      {
        log: {
          info: () => {},
          warn: (event) => {
            warnings.push(event);
          },
          error: () => {},
        },
      },
    );
    try {
      const rows = await unsignedDb.orm.public.Feedback.select('id').all();
      expect(rows).toEqual([]);
      expect(warnings.length).toBeGreaterThanOrEqual(1);
    } finally {
      await unsignedDb.close();
      await unsignedPg.close();
    }
  });
});
