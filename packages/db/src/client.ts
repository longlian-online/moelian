import { PrismaPg } from '@prisma/adapter-pg';

import type { Prisma } from './generated/prisma/client.ts';
import { PrismaClient } from './generated/prisma/client.ts';

export interface CreatePrismaClientOptions {
  connectionString: string;
  max?: number;
  idleTimeoutMillis?: number;
  connectionTimeoutMillis?: number;
}

export const createPrismaClient = (options: CreatePrismaClientOptions) => {
  const adapter = new PrismaPg(options);
  // SQL 和查询参数可能包含用户数据，因此默认不开启 Prisma 查询日志。
  return new PrismaClient({ adapter });
};

export type DbClient = ReturnType<typeof createPrismaClient>;
export type DbTransactionClient = Prisma.TransactionClient;
