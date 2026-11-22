import type { PrismaClient } from '@prisma/client';
import type COS from 'cos-nodejs-sdk-v5';

export type NitroCosClient = COS;

declare module 'nitropack' {
  interface NitroApp {
    prisma: PrismaClient;
    cosClient?: NitroCosClient;
  }
}
