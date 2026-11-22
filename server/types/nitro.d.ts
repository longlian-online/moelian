import type COS from 'cos-nodejs-sdk-v5';

import type { PrismaClient } from '~~/generated/prisma/client';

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
