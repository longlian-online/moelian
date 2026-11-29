import { createPrismaClient } from '@moelian/db';

export * from '@moelian/db';

const prismaClientSingleton = () =>
  createPrismaClient({
    connectionString: process.env.DATABASE_URL ?? '',
  });

const globalForPrisma = globalThis as typeof globalThis & {
  prismaGlobal?: ReturnType<typeof prismaClientSingleton>;
};

export const prisma = globalForPrisma.prismaGlobal ?? prismaClientSingleton();
if (process.env.NODE_ENV !== 'production') globalForPrisma.prismaGlobal = prisma;
