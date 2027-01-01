import { PGlite } from '@electric-sql/pglite';
import { createPgConfig } from '@electric-sql/pglite/node-postgres';

import type { DbClient } from '@moelian/db';
import { createPrismaClient } from '@moelian/db';
import { listMigrationNames, readMigrationSql } from '@moelian/db/migrations';

import { resetApiTestDatabase } from './test-db.ts';

export interface PgliteTestDb {
  db: DbClient;
  pg: PGlite;
  reset: () => Promise<void>;
  close: () => Promise<void>;
}

const patchPgliteParseForPrisma = (pgConfig: ReturnType<typeof createPgConfig>): void => {
  const originalParse = pgConfig.connection.parse.bind(pgConfig.connection);
  // PrismaPg 传入自定义 types parser 对象而非 OID 数组，pglite 0.5 的 shim 仅接受数组或 undefined。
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

export const createPgliteTestDb = async (): Promise<PgliteTestDb> => {
  const pg = new PGlite();
  const migrationNames = await listMigrationNames();
  for (const name of migrationNames) {
    await pg.exec(await readMigrationSql(name));
  }

  const pgConfig = createPgConfig(pg);
  patchPgliteParseForPrisma(pgConfig);

  // 单连接池确保并发 Promise.all 查询在单线程 WASM PGlite 上顺序复用同一连接。
  const db = createPrismaClient({
    host: pgConfig.host,
    port: pgConfig.port,
    user: pgConfig.user,
    password: pgConfig.password,
    database: pgConfig.database,
    max: 1,
    // @ts-expect-error -- PGlite createPgConfig 注入的虚拟连接构造器不在 @types/pg 公开类型内
    connection: pgConfig.connection,
  });

  return {
    db,
    pg,
    reset: () => resetApiTestDatabase(db),
    close: async () => {
      await db.close();
      await pg.close();
    },
  };
};
