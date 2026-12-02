import { PrismaPg } from '@prisma/adapter-pg';

import type { Prisma } from './generated/prisma/client.ts';
import { PrismaClient } from './generated/prisma/client.ts';

type PrismaPgConfigInput = Exclude<ConstructorParameters<typeof PrismaPg>[0], { connect: unknown }>;

const UTC_SESSION_OPTION = '-c timezone=UTC';

const withUtcSession = (input: PrismaPgConfigInput): PrismaPgConfigInput => {
  if (typeof input === 'string') {
    return { connectionString: input, options: UTC_SESSION_OPTION };
  }
  const existing = input.options?.trim();
  return {
    ...input,
    options: existing ? `${existing} ${UTC_SESSION_OPTION}` : UTC_SESSION_OPTION,
  };
};

export const createPrismaClient = (input: PrismaPgConfigInput) => {
  const adapter = new PrismaPg(withUtcSession(input));
  // SQL 和查询参数可能包含用户数据，因此默认不开启 Prisma 查询日志。
  return new PrismaClient({ adapter });
};

export type DbClient = ReturnType<typeof createPrismaClient>;
export type DbTransactionClient = Prisma.TransactionClient;
