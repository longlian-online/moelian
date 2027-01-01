import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

import {
  defineConfig as definePostgresConfig,
  postgres18,
  postgresDriver,
  prisma7Schema,
} from '@prisma/orm-postgres/config';
import { definePrismaConfig } from 'prisma/config';

import { buildDefaultLocalDatabaseUrl, DEFAULT_LOCAL_DB_PORT } from './src/local-guard.ts';

const ENV_CANDIDATES = [
  fileURLToPath(new URL('./.env', import.meta.url)),
  fileURLToPath(new URL('../../.env', import.meta.url)),
];

const nonEmpty = (raw: string | undefined): string | undefined => {
  const trimmed = raw?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
};

const readEnvFile = (filePath: string): Record<string, string | undefined> | null => {
  if (!existsSync(filePath)) {
    return null;
  }
  return parseEnv(readFileSync(filePath, 'utf8'));
};

const parseOptionalPort = (raw: string | undefined): number | undefined => {
  const value = nonEmpty(raw);
  if (value === undefined) return undefined;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65_535 ? parsed : undefined;
};

const resolveDatabaseUrl = (): string => {
  const explicitUrl = nonEmpty(process.env.DATABASE_URL);
  if (explicitUrl !== undefined) {
    return explicitUrl;
  }

  let localPortOverride = parseOptionalPort(process.env.MOELIAN_DB_PORT);
  for (const envPath of ENV_CANDIDATES) {
    const vars = readEnvFile(envPath);
    if (!vars) continue;
    const envUrl = nonEmpty(vars.DATABASE_URL);
    if (envUrl !== undefined) {
      return envUrl;
    }
    localPortOverride ??= parseOptionalPort(vars.MOELIAN_DB_PORT);
  }
  if (localPortOverride !== undefined) {
    return buildDefaultLocalDatabaseUrl(localPortOverride);
  }

  return buildDefaultLocalDatabaseUrl(DEFAULT_LOCAL_DB_PORT);
};

export default definePrismaConfig({
  orm: definePostgresConfig({
    contract: prisma7Schema('prisma/schema.prisma', {
      requiredCapabilities: [...postgres18, ...postgresDriver],
    }),
    output: 'src/generated/prisma8',
    db: {
      connection: resolveDatabaseUrl(),
    },
  }),
});
