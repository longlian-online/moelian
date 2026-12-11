import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

import { defineConfig } from 'prisma/config';

import { buildDefaultLocalDatabaseUrl, DEFAULT_LOCAL_DB_PORT } from './src/local-guard.ts';

const LOCAL_ENV_CANDIDATES = [
  fileURLToPath(new URL('./.env.local', import.meta.url)),
  fileURLToPath(new URL('../../.env.local', import.meta.url)),
];

const FALLBACK_ENV_CANDIDATES = [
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
  for (const envPath of LOCAL_ENV_CANDIDATES) {
    const vars = readEnvFile(envPath);
    if (!vars) continue;
    const localUrl = nonEmpty(vars.DATABASE_URL);
    if (localUrl !== undefined) {
      return localUrl;
    }
    localPortOverride ??= parseOptionalPort(vars.MOELIAN_DB_PORT);
  }
  if (localPortOverride !== undefined) {
    return buildDefaultLocalDatabaseUrl(localPortOverride);
  }

  for (const envPath of FALLBACK_ENV_CANDIDATES) {
    const vars = readEnvFile(envPath);
    if (!vars) continue;
    const fallbackUrl = nonEmpty(vars.DATABASE_URL);
    if (fallbackUrl !== undefined) {
      return fallbackUrl;
    }
    const fallbackPort = parseOptionalPort(vars.MOELIAN_DB_PORT);
    if (fallbackPort !== undefined) {
      return buildDefaultLocalDatabaseUrl(fallbackPort);
    }
  }

  return buildDefaultLocalDatabaseUrl(DEFAULT_LOCAL_DB_PORT);
};

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: resolveDatabaseUrl(),
  },
});
