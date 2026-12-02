import { PrismaPg } from '@prisma/adapter-pg';

import type { Prisma } from './generated/prisma/client.ts';
import { PrismaClient } from './generated/prisma/client.ts';

type PrismaPgAdapterInput = ConstructorParameters<typeof PrismaPg>[0];

export const createPrismaClient = (input: PrismaPgAdapterInput) => {
  const adapter = new PrismaPg(input);
  // SQL 和查询参数可能包含用户数据，因此默认不开启 Prisma 查询日志。
  return new PrismaClient({ adapter });
};

export type DbClient = ReturnType<typeof createPrismaClient>;
export type DbTransactionClient = Prisma.TransactionClient;
