import type { SqlMiddleware } from '@prisma/orm-postgres/family-runtime';
import type { PostgresClient, PostgresTransactionContext } from '@prisma/orm-postgres/runtime';
import postgres from '@prisma/orm-postgres/runtime';
import type { PoolConfig } from 'pg';
import { Pool } from 'pg';

import type { Contract } from './contract.ts';
import { contract } from './contract.ts';

const UTC_SESSION_OPTION = '-c timezone=UTC';

export interface DbClient extends PostgresClient<Contract> {
  readonly pool: Pool;
}

export type DbTransactionClient = PostgresTransactionContext<Contract>;
export type DbQueryable = DbClient | DbTransactionClient;

export type DbRuntimeLog = NonNullable<Parameters<typeof postgres>[0]['log']>;

export interface CreatePrismaClientOptions {
  verifyContractSignature?: false | 'onFirstUse';
  middleware?: ReadonlyArray<SqlMiddleware>;
  log?: DbRuntimeLog;
}

const withUtcSession = (input: string | PoolConfig): PoolConfig => {
  if (typeof input === 'string') {
    return { connectionString: input, options: UTC_SESSION_OPTION };
  }
  const existing = input.options?.trim();
  return {
    ...input,
    options: existing ? `${existing} ${UTC_SESSION_OPTION}` : UTC_SESSION_OPTION,
  };
};

export const createPrismaClient = (
  input: string | PoolConfig,
  options: CreatePrismaClientOptions = {},
): DbClient => {
  const pool = new Pool(withUtcSession(input));
  const client = postgres({
    contract,
    pg: pool,
    verifyContractSignature: options.verifyContractSignature ?? 'onFirstUse',
    ...(options.middleware === undefined ? {} : { middleware: [...options.middleware] }),
    ...(options.log === undefined ? {} : { log: options.log }),
  });

  const closeClient = client.close.bind(client);
  let closePromise: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closePromise ??= (async () => {
      try {
        await closeClient();
      } finally {
        if (!pool.ending && !pool.ended) {
          await pool.end();
        }
      }
    })();
    return closePromise;
  };

  return Object.assign(client, {
    pool,
    close,
    [Symbol.asyncDispose]: close,
  });
};
