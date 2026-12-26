import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { log, note, spinner } from '@clack/prompts';
import { execa } from 'execa';
import pc from 'picocolors';

import { assertLocalDatabaseUrl } from '@moelian/db/local-guard';

import { formatComposeFailureGuidance, formatNoDockerGuidance } from './dev/infra.mts';
import { isComposeManagedRedisUrl, resolveConfiguredPorts } from './dev/profile.mts';
import { detectRuntime } from './dev/runtime.mts';
import { loadEnvFileIfExists, nonEmptyEnv } from './local-env.mts';

export const DEFAULT_TEST_DB_NAME = 'moelian_api_test';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_INTEGRATION_TARGET = 'apps/api/tests/integration/';
const SAFE_DB_NAME_RE = /^\w+$/;
const TEST_DB_SUFFIX_RE = /_test$/i;
const LEADING_SLASH_RE = /^\//;
const REDIS_PROTOCOLS = new Set(['redis:', 'rediss:']);
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const LOCAL_REDIS_HOSTS = new Set([
  ...LOOPBACK_HOSTS,
  'redis',
  'host.docker.internal',
  'host.orb.internal',
]);

export interface IsolatedTestDatabase {
  url: string;
  databaseName: string;
}

export interface IntegrationTestTarget {
  databaseUrl: string;
  databaseName: string;
  redisUrl: string;
  dbPort: number;
  redisPort: number;
  needsComposePostgres: boolean;
  needsComposeRedis: boolean;
}

const HELP_TEXT = [
  pc.bold('moelian test:integration'),
  '',
  pc.cyan('Usage:'),
  '  pnpm test:integration [vitest-args...]   Start local PG + Redis, migrate moelian_api_test & run integration specs',
  '  pnpm test:integration --no-docker        Skip docker compose startup (use already-running local PG / Redis)',
  '',
  pc.cyan('Env overrides (must stay local; DB name must end with "_test"):'),
  '  API_TEST_DATABASE_URL                    Override isolated local PostgreSQL test database URL',
  '  API_TEST_REDIS_URL                       Override local Redis URL',
].join('\n');

const normalizeHostname = (rawHostname: string): string => {
  const lower = rawHostname.trim().toLowerCase();
  return lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower;
};

export const buildDefaultTestDatabaseUrl = (port: number): string =>
  `postgresql://moelian:moelian@127.0.0.1:${port}/${DEFAULT_TEST_DB_NAME}?schema=public`;

export const buildDefaultTestRedisUrl = (port: number): string => `redis://127.0.0.1:${port}`;

export const assertIsolatedTestDatabaseUrl = (rawUrl: string | undefined): IsolatedTestDatabase => {
  const url = assertLocalDatabaseUrl(rawUrl, 'integration tests');
  const parsed = new URL(url);
  const databaseName = decodeURIComponent(parsed.pathname.replace(LEADING_SLASH_RE, ''));

  if (!SAFE_DB_NAME_RE.test(databaseName) || !TEST_DB_SUFFIX_RE.test(databaseName)) {
    throw new Error(
      `Refusing integration tests on non-isolated database "${databaseName || '<empty>'}" (database name must contain only [a-z0-9_] and end with "_test")`,
    );
  }

  return { url, databaseName };
};

export const assertLocalRedisUrl = (rawUrl: string | undefined): string => {
  const trimmed = rawUrl?.trim() ?? '';
  if (trimmed.length === 0) {
    throw new Error('Refusing integration tests: API_TEST_REDIS_URL is not set');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Refusing integration tests: API_TEST_REDIS_URL is not a valid URL');
  }

  if (!REDIS_PROTOCOLS.has(parsed.protocol)) {
    throw new Error(
      'Refusing integration tests: API_TEST_REDIS_URL must use redis:// or rediss://',
    );
  }

  const host = normalizeHostname(parsed.hostname);
  const isLocal =
    LOCAL_REDIS_HOSTS.has(host) || (host.endsWith('.local') && host.length > '.local'.length);
  if (!isLocal) {
    throw new Error(
      `Refusing integration tests on non-local Redis host "${host}" (allowed: localhost, 127.0.0.1, ::1, redis, *.local)`,
    );
  }

  return trimmed;
};

const isComposeManagedTestPostgresUrl = (rawUrl: string, composePort: number): boolean => {
  try {
    const parsed = new URL(rawUrl);
    const host = normalizeHostname(parsed.hostname);
    const port = parsed.port ? Number(parsed.port) : 5432;
    return LOOPBACK_HOSTS.has(host) && port === composePort && parsed.username === 'moelian';
  } catch {
    return false;
  }
};

export const resolveIntegrationTarget = (input: {
  env: NodeJS.ProcessEnv;
  dotEnvVars?: Record<string, string>;
}): IntegrationTestTarget => {
  const mergedPortVars: Record<string, string> = {
    ...input.dotEnvVars,
  };
  const envDbPort = nonEmptyEnv(input.env.MOELIAN_DB_PORT);
  if (envDbPort !== undefined) {
    mergedPortVars.MOELIAN_DB_PORT = envDbPort;
  }
  const envRedisPort = nonEmptyEnv(input.env.MOELIAN_REDIS_PORT);
  if (envRedisPort !== undefined) {
    mergedPortVars.MOELIAN_REDIS_PORT = envRedisPort;
  }

  const ports = resolveConfiguredPorts(mergedPortVars);
  const rawDatabaseUrl =
    nonEmptyEnv(input.env.API_TEST_DATABASE_URL) ?? buildDefaultTestDatabaseUrl(ports.db);
  const rawRedisUrl =
    nonEmptyEnv(input.env.API_TEST_REDIS_URL) ?? buildDefaultTestRedisUrl(ports.redis);

  const db = assertIsolatedTestDatabaseUrl(rawDatabaseUrl);
  const redisUrl = assertLocalRedisUrl(rawRedisUrl);

  return {
    databaseUrl: db.url,
    databaseName: db.databaseName,
    redisUrl,
    dbPort: ports.db,
    redisPort: ports.redis,
    needsComposePostgres: isComposeManagedTestPostgresUrl(db.url, ports.db),
    needsComposeRedis: isComposeManagedRedisUrl(redisUrl, ports.redis),
  };
};

const commandFailureDetail = (stderr: string, stdout: string, fallback: string): string => {
  const errText = stderr.trim();
  if (errText.length > 0) return errText;
  const outText = stdout.trim();
  return outText.length > 0 ? outText : fallback;
};

const ensureComposeTestServices = async (target: IntegrationTestTarget): Promise<void> => {
  const services: Array<string> = [];
  if (target.needsComposePostgres) services.push('postgres');
  if (target.needsComposeRedis) services.push('redis');
  if (services.length === 0) return;

  const runtime = await detectRuntime();
  if (!runtime.dockerAvailable) {
    note(formatNoDockerGuidance(), 'Docker not running');
    throw new Error('Start Docker / OrbStack, or pass --no-docker with local PG & Redis URLs');
  }
  if (!runtime.composeAvailable) {
    throw new Error('Docker Compose plugin not found');
  }

  const spin = spinner();
  spin.start(`Starting local integration containers (${services.join(', ')})...`);
  const upRes = await execa('docker', ['compose', 'up', '-d', '--wait', ...services], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      MOELIAN_DB_PORT: String(target.dbPort),
      MOELIAN_REDIS_PORT: String(target.redisPort),
    },
    reject: false,
  });
  if (upRes.exitCode !== 0) {
    spin.error('Container startup failed');
    note(formatComposeFailureGuidance(), 'Container startup troubleshooting');
    throw new Error(commandFailureDetail(upRes.stderr, upRes.stdout, 'docker compose up failed'));
  }
  spin.stop(`Containers ready (${services.join(', ')})`);

  if (target.needsComposePostgres) {
    // 已有本地 Postgres 数据卷不会重跑 docker-entrypoint-initdb.d，此处按需补建隔离测试库。
    const checkDb = await execa(
      'docker',
      [
        'compose',
        'exec',
        '-T',
        'postgres',
        'psql',
        '-U',
        'moelian',
        '-d',
        'postgres',
        '-tAc',
        `SELECT 1 FROM pg_database WHERE datname = '${target.databaseName}'`,
      ],
      { cwd: REPO_ROOT, reject: false },
    );
    if (checkDb.exitCode !== 0) {
      throw new Error(
        commandFailureDetail(checkDb.stderr, checkDb.stdout, 'Failed to check test database'),
      );
    }
    if (checkDb.stdout.trim() !== '1') {
      const createSpin = spinner();
      createSpin.start(`Creating isolated test database (${target.databaseName})...`);
      const createDb = await execa(
        'docker',
        [
          'compose',
          'exec',
          '-T',
          'postgres',
          'psql',
          '-U',
          'moelian',
          '-d',
          'postgres',
          '-v',
          'ON_ERROR_STOP=1',
          '-c',
          `CREATE DATABASE "${target.databaseName}"`,
        ],
        { cwd: REPO_ROOT, reject: false },
      );
      if (createDb.exitCode !== 0) {
        createSpin.error('Failed to create test database');
        throw new Error(
          commandFailureDetail(createDb.stderr, createDb.stdout, 'CREATE DATABASE failed'),
        );
      }
      createSpin.stop(`Isolated test database ready (${target.databaseName})`);
    }
  }
};

const runCli = async (): Promise<void> => {
  const rawArgs = process.argv.slice(2);
  if (rawArgs.includes('-h') || rawArgs.includes('--help')) {
    process.stdout.write(`${HELP_TEXT}\n`);
    return;
  }

  let skipDocker = false;
  const passthroughArgs: Array<string> = [];
  for (const arg of rawArgs) {
    if (arg === '--no-docker') {
      skipDocker = true;
    } else {
      passthroughArgs.push(arg);
    }
  }

  const dotEnvVars = loadEnvFileIfExists(resolve(REPO_ROOT, '.env')) ?? {};
  const target = resolveIntegrationTarget({ env: process.env, dotEnvVars });

  if (!skipDocker) {
    await ensureComposeTestServices(target);
  }

  const migrateSpin = spinner();
  migrateSpin.start(`Applying Prisma migrations to ${target.databaseName}...`);
  const migrateRes = await execa('pnpm', ['-F', '@moelian/db', 'migrate:deploy'], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      DATABASE_URL: target.databaseUrl,
    },
    reject: false,
  });
  if (migrateRes.exitCode !== 0) {
    migrateSpin.error('Migration failed');
    throw new Error(
      commandFailureDetail(migrateRes.stderr, migrateRes.stdout, 'prisma migrate deploy failed'),
    );
  }
  migrateSpin.stop(`Migrations up to date (${target.databaseName})`);

  const vitestArgs = passthroughArgs.length > 0 ? passthroughArgs : [DEFAULT_INTEGRATION_TARGET];
  const testRes = await execa('pnpm', ['exec', 'vitest', 'run', ...vitestArgs], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      API_TEST_DATABASE_URL: target.databaseUrl,
      API_TEST_REDIS_URL: target.redisUrl,
    },
    stdio: 'inherit',
    reject: false,
  });

  if (testRes.exitCode !== 0) {
    process.exitCode = testRes.exitCode ?? 1;
  }
};

const isDirectExecution = (): boolean =>
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution()) {
  try {
    await runCli();
  } catch (error: unknown) {
    log.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
