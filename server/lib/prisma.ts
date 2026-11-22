import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '~~/generated/prisma/client';

export * from '~~/generated/prisma/client';

const prismaClientSingleton = () => {
  const adapter = new PrismaPg({
    connectionString: process.env.DATABASE_URL ?? '',
  });
  // SQL 和查询参数可能包含用户数据，因此不将其收集到日志中。
  const prisma = new PrismaClient({ adapter });
  return prisma;
};

const globalForPrisma = globalThis as typeof globalThis & {
  prismaGlobal?: ReturnType<typeof prismaClientSingleton>;
};

export const prisma = globalForPrisma.prismaGlobal ?? prismaClientSingleton();
if (process.env.NODE_ENV !== 'production') globalForPrisma.prismaGlobal = prisma;
