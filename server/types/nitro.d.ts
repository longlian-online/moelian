import type { PrismaClient } from '@prisma/client';
import type COS from 'cos-nodejs-sdk-v5';

export type NitroCosClient = COS;

interface MoelianNitroApp {
  prisma: PrismaClient;
  cosClient?: NitroCosClient;
}

declare module 'nitropack' {
  interface NitroApp extends MoelianNitroApp {}
}

declare module 'nitropack/types' {
  interface NitroApp extends MoelianNitroApp {}
}
