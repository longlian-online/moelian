import { fileURLToPath } from 'node:url';

import { defineConfig } from 'prisma/config';

const ENV_CANDIDATES = [
  fileURLToPath(new URL('./.env', import.meta.url)),
  fileURLToPath(new URL('../../.env', import.meta.url)),
];

const loadLocalEnv = (): void => {
  if (process.env.DATABASE_URL) {
    return;
  }

  for (const envPath of ENV_CANDIDATES) {
    try {
      process.loadEnvFile(envPath);
      if (process.env.DATABASE_URL) {
        return;
      }
    } catch (error: unknown) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        continue;
      }
      throw error;
    }
  }
};

loadLocalEnv();

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: process.env.DATABASE_URL ?? '',
  },
});
