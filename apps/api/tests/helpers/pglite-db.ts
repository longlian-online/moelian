import { PGlite } from '@electric-sql/pglite';

import type { DbClient } from '@moelian/db';
import { applyMigrationsToPglite, createPglitePrismaClient } from '@moelian/db/testing/pglite';

import { resetApiTestDatabase } from './test-db.ts';

export interface PgliteTestDb {
  db: DbClient;
  pg: PGlite;
  reset: () => Promise<void>;
  close: () => Promise<void>;
}

export const createPgliteTestDb = async (): Promise<PgliteTestDb> => {
  const pg = new PGlite();
  await applyMigrationsToPglite(pg);
  const db = createPglitePrismaClient(pg);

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
