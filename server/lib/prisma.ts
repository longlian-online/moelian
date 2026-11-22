import { PrismaClient } from '_db';

export * from '_db';

const prismaClientSingleton = () => {
  // SQL 和查询参数可能包含用户数据，因此不将其收集到日志中。
  const prisma = new PrismaClient();
  return prisma;
};

const globalForPrisma = globalThis as typeof globalThis & {
  prismaGlobal?: ReturnType<typeof prismaClientSingleton>;
};

export const prisma = globalForPrisma.prismaGlobal ?? prismaClientSingleton();
if (process.env.NODE_ENV !== 'production') globalForPrisma.prismaGlobal = prisma;
