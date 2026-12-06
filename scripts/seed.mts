import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createPrismaClient } from '@moelian/db';
import {
  assertLocalDatabaseUrl,
  buildDefaultLocalDatabaseUrl,
  DEFAULT_LOCAL_DB_PORT,
} from '@moelian/db/local-guard';

import { loadEnvFileIfExists, nonEmptyEnv, resolveLocalStorageDir } from './local-env.mts';
import { DEV_SEED_ACCOUNTS } from './seed/accounts.mts';
import { seedDevDatabase } from './seed/database.mts';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const parsePort = (raw: string | undefined): number | undefined => {
  const value = nonEmptyEnv(raw);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65_535 ? parsed : undefined;
};

const resolveSeedTarget = (): { readonly databaseUrl: string; readonly storageDir: string } => {
  const localOverrides = loadEnvFileIfExists(resolve(REPO_ROOT, '.env.local')) ?? {};
  const explicitUrl =
    nonEmptyEnv(process.env.DATABASE_URL) ?? nonEmptyEnv(localOverrides.DATABASE_URL);
  const port =
    parsePort(process.env.MOELIAN_DB_PORT) ??
    parsePort(localOverrides.MOELIAN_DB_PORT) ??
    DEFAULT_LOCAL_DB_PORT;
  const databaseUrl = explicitUrl ?? buildDefaultLocalDatabaseUrl(port);

  const storageDir = resolveLocalStorageDir(REPO_ROOT, {
    ...localOverrides,
    ...(process.env.LOCAL_STORAGE_DIR !== undefined
      ? { LOCAL_STORAGE_DIR: process.env.LOCAL_STORAGE_DIR }
      : {}),
  });

  return { databaseUrl, storageDir };
};

const run = async (): Promise<void> => {
  const args = new Set(process.argv.slice(2));
  const mode = args.has('--reset') ? 'reset' : 'if-empty';
  const actionName = mode === 'reset' ? 'db:reset' : 'db:seed';

  const target = resolveSeedTarget();
  const databaseUrl = assertLocalDatabaseUrl(target.databaseUrl, actionName);

  const db = createPrismaClient({ connectionString: databaseUrl });
  try {
    const result = await seedDevDatabase(db, { mode, storageDir: target.storageDir });
    if (result.status === 'skipped') {
      process.stdout.write('Seed skipped (database already populated; pass --reset to rebuild)\n');
    } else {
      const counts = result.counts;
      process.stdout.write(
        `Seed complete (works=${counts?.works ?? 0}, chapters=${counts?.chapters ?? 0}, events=${counts?.analyticsEvents ?? 0})\n` +
          `Accounts: ${DEV_SEED_ACCOUNTS.admin.username} / ${DEV_SEED_ACCOUNTS.admin.password} (${DEV_SEED_ACCOUNTS.editor.username} / ${DEV_SEED_ACCOUNTS.editor.password})\n`,
      );
    }
  } finally {
    await db.$disconnect();
  }
};

try {
  await run();
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}
