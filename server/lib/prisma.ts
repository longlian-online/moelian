import { PrismaClient } from "_db";
export * from "_db";

const prismaClientSingleton = () => {
  // SQL 和查询参数可能包含用户数据，因此不将其收集到日志中。
  const prisma = new PrismaClient();
    return prisma
};



declare const globalThis: {
  prismaGlobal: ReturnType<typeof prismaClientSingleton>;
} & typeof global;

export const prisma = globalThis.prismaGlobal ?? prismaClientSingleton();
if (process.env.NODE_ENV !== "production") globalThis.prismaGlobal = prisma;
