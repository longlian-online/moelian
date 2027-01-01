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

export interface CreatePrismaClientOptions {
  verifyContractSignature?: false | 'onFirstUse';
  middleware?: ReadonlyArray<SqlMiddleware>;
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
  // PR 1 尚未对 SIT/生产库执行 prisma db sign，暂关运行期签名校验；PR 2 签名后移除该默认项。
  const client = postgres({
    contract,
    pg: pool,
    verifyContractSignature: options.verifyContractSignature ?? false,
    ...(options.middleware === undefined ? {} : { middleware: [...options.middleware] }),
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
