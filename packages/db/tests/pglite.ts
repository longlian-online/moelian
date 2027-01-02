import { readdir, readFile } from 'node:fs/promises';

import type { PGlite } from '@electric-sql/pglite';
import { createPgConfig } from '@electric-sql/pglite/node-postgres';

import type { CreatePrismaClientOptions, DbClient } from '../src/client.ts';
import { createPrismaClient } from '../src/client.ts';
import { contract } from '../src/contract.ts';

const MIGRATIONS_APP_DIR = new URL('../migrations/app/', import.meta.url);

interface MigrationManifest {
  readonly from: string | null;
  readonly to: string;
}

export interface PrismaMigrationPackage {
  readonly name: string;
  readonly from: string | null;
  readonly to: string;
  readonly statements: ReadonlyArray<string>;
}

export interface PgliteExecLike {
  exec: (sql: string) => Promise<unknown>;
}

export interface ApplyMigrationsToPgliteOptions {
  readonly sign?: boolean;
}

const parseManifest = (raw: unknown, name: string): MigrationManifest => {
  if (typeof raw !== 'object' || raw === null || !('from' in raw) || !('to' in raw)) {
    throw new Error(`迁移清单格式非法: ${name}/migration.json`);
  }
  const from: unknown = Reflect.get(raw, 'from');
  const to: unknown = Reflect.get(raw, 'to');
  if ((from !== null && typeof from !== 'string') || typeof to !== 'string' || to.length === 0) {
    throw new Error(`迁移清单缺少合法 from/to 哈希: ${name}/migration.json`);
  }
  return { from, to };
};

const parseOpsStatements = (raw: unknown, name: string): Array<string> => {
  if (!Array.isArray(raw)) {
    throw new Error(`迁移操作列表格式非法: ${name}/ops.json`);
  }
  const statements: Array<string> = [];
  for (const op of raw as ReadonlyArray<unknown>) {
    if (typeof op !== 'object' || op === null || !('execute' in op)) {
      throw new Error(`迁移操作缺少 execute 列表: ${name}/ops.json`);
    }
    const execute: unknown = Reflect.get(op, 'execute');
    if (!Array.isArray(execute)) {
      throw new Error(`迁移操作缺少 execute 列表: ${name}/ops.json`);
    }
    for (const step of execute as ReadonlyArray<unknown>) {
      if (typeof step !== 'object' || step === null || !('sql' in step)) {
        throw new Error(`迁移操作步骤缺少 sql 字段: ${name}/ops.json`);
      }
      const sql: unknown = Reflect.get(step, 'sql');
      if (typeof sql !== 'string') {
        throw new Error(`迁移操作步骤缺少 sql 字段: ${name}/ops.json`);
      }
      statements.push(sql);
    }
  }
  return statements;
};

export const listMigrationPackages = async (): Promise<Array<PrismaMigrationPackage>> => {
  const entries = await readdir(MIGRATIONS_APP_DIR, { withFileTypes: true });
  const dirNames = entries
    .filter((entry) => entry.isDirectory() && entry.name !== 'refs')
    .map((entry) => entry.name)
    .toSorted();

  const loadedPackages = await Promise.all(
    dirNames.map(async (name): Promise<PrismaMigrationPackage> => {
      const [manifestText, opsText] = await Promise.all([
        readFile(new URL(`${name}/migration.json`, MIGRATIONS_APP_DIR), 'utf8'),
        readFile(new URL(`${name}/ops.json`, MIGRATIONS_APP_DIR), 'utf8'),
      ]);
      const manifest = parseManifest(JSON.parse(manifestText) as unknown, name);
      const statements = parseOpsStatements(JSON.parse(opsText) as unknown, name);
      return { name, from: manifest.from, to: manifest.to, statements };
    }),
  );

  const byFrom = new Map<string | null, PrismaMigrationPackage>();
  for (const pkg of loadedPackages) {
    if (byFrom.has(pkg.from)) {
      throw new Error(`检测到重复迁移起点 (${pkg.from ?? 'null'}): ${pkg.name}`);
    }
    byFrom.set(pkg.from, pkg);
  }

  const ordered: Array<PrismaMigrationPackage> = [];
  let cursor: string | null = null;
  while (byFrom.has(cursor)) {
    const pkg = byFrom.get(cursor);
    if (!pkg) break;
    ordered.push(pkg);
    byFrom.delete(cursor);
    cursor = pkg.to;
  }

  const expectedHash = contract.storage.storageHash;
  if (ordered.length === 0 || cursor !== expectedHash) {
    throw new Error(
      `迁移图终态 (${cursor ?? 'null'}) 与当前契约 storageHash (${expectedHash}) 不一致`,
    );
  }
  return ordered;
};

const buildContractSignatureSql = (): string => {
  const coreHash = contract.storage.storageHash;
  const profileHash = contract.profileHash;
  return `
CREATE SCHEMA IF NOT EXISTS "prisma";
CREATE TABLE IF NOT EXISTS "prisma"."signatures" (
  "space" text PRIMARY KEY,
  "core_hash" text NOT NULL,
  "profile_hash" text NOT NULL,
  "invariants" text[] NOT NULL DEFAULT '{}',
  "signed_at" timestamptz NOT NULL DEFAULT now()
);
INSERT INTO "prisma"."signatures" ("space", "core_hash", "profile_hash")
VALUES ('app', '${coreHash}', '${profileHash}')
ON CONFLICT ("space") DO UPDATE
SET "core_hash" = EXCLUDED."core_hash",
    "profile_hash" = EXCLUDED."profile_hash",
    "signed_at" = now();
`.trim();
};

const SEMICOLON_SUFFIX_RE = /;\s*$/;

/** 仅限 PGlite 单测：按 Prisma 8 迁移图拓扑顺序向内存 PGlite 回放 DDL 并写入契约签名。 */
export const applyMigrationsToPglite = async (
  pg: PgliteExecLike,
  options: ApplyMigrationsToPgliteOptions = {},
): Promise<Array<PrismaMigrationPackage>> => {
  const packages = await listMigrationPackages();
  const batchStatements = packages.flatMap((pkg) =>
    pkg.statements.map((sql) => `${sql.trim().replace(SEMICOLON_SUFFIX_RE, '')};`),
  );
  if (options.sign !== false) {
    batchStatements.push(buildContractSignatureSql());
  }
  await pg.exec(batchStatements.join('\n'));
  return packages;
};

const patchPgliteParseForPrisma = (pgConfig: ReturnType<typeof createPgConfig>): void => {
  const originalParse = pgConfig.connection.parse.bind(pgConfig.connection);
  // Prisma 8 pg 驱动传入自定义 types 对象而非 OID 数组，pglite 0.5 的 shim 仅接受数组或 undefined。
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

/** 仅限 PGlite 单测：基于内存 PGlite 实例创建单连接 Prisma 8 客户端并挂载兼容补丁。 */
export const createPglitePrismaClient = (
  pg: PGlite,
  options?: CreatePrismaClientOptions,
): DbClient => {
  const pgConfig = createPgConfig(pg);
  patchPgliteParseForPrisma(pgConfig);
  // 单连接池确保并发 Promise.all 查询在单线程 WASM PGlite 上顺序复用同一连接。
  return createPrismaClient(
    {
      host: pgConfig.host,
      port: pgConfig.port,
      user: pgConfig.user,
      password: pgConfig.password,
      database: pgConfig.database,
      max: 1,
      // @ts-expect-error -- PGlite createPgConfig 注入的虚拟连接构造器不在 @types/pg 公开类型内
      connection: pgConfig.connection,
    },
    options,
  );
};
