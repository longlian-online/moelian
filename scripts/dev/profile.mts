import { existsSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  buildDefaultLocalDatabaseUrl,
  DEFAULT_LOCAL_DB_PORT,
  isLocalDatabaseUrl,
} from '@moelian/db/local-guard';

import {
  loadEnvFileIfExists,
  nonEmptyEnv,
  resolveLocalMailDir,
  resolveLocalStorageDir,
} from '../local-env.mts';
import type { ContainerRuntime } from './runtime.mts';

export type DevAppName = 'api' | 'admin' | 'main';
export type DevEnvName = 'mock' | 'env' | (string & {});

export const DEV_APP_ORDER = ['api', 'admin', 'main'] as const;
export const DEFAULT_LOCAL_JWT_SECRET = 'moelian-local-dev-jwt-secret-0123456789abcdef';

const DEFAULT_LOCAL_REDIS_PORT = 56_379;
const DEFAULT_PORTS = Object.freeze({
  api: 3001,
  admin: 5173,
  main: 3000,
  db: DEFAULT_LOCAL_DB_PORT,
  redis: DEFAULT_LOCAL_REDIS_PORT,
});

export const ORBSTACK_DOMAINS = Object.freeze({
  main: 'https://moelian.orb.local',
  admin: 'https://admin.moelian.orb.local',
  api: 'https://api.moelian.orb.local',
});

const MANAGED_ENV_PREFIXES = [
  'MOELIAN_',
  'API_',
  'AUTH_COOKIE_',
  'CORS_',
  'MAIL_',
  'SMTP_',
  'REDIS_',
  'STORAGE_',
  'LOCAL_STORAGE_',
  'COS_',
  'OTEL_',
  'ADMIN_DEV_',
  'MAIN_DEV_',
  'VITE_',
  'NUXT_',
] as const;

const MANAGED_ENV_EXACT_KEYS = new Set([
  'DATABASE_URL',
  'JWT_SECRET',
  'MAIN_ALLOWED_ORIGINS',
  'ADMIN_ALLOWED_ORIGINS',
  'DOCS_ENABLED',
  'CRON_ENABLED',
  'LOG_LEVEL',
  'LOG_FORMAT',
]);

const KNOWN_BOOLEAN_FLAGS = new Set([
  '--api',
  '--admin',
  '--main',
  '--all',
  '--reset',
  '--verbose',
  '-v',
  '-h',
  '--help',
]);
const SUBCOMMANDS = new Set(['down', 'doctor']);
const RESERVED_DISCOVERED_ENV_NAMES = new Set(['mock', 'env']);
const ENV_NAME_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const NAMED_ENV_FILE_PATTERN = /^\.env\.([a-z0-9][a-z0-9-]*)\.local$/;
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const FORBIDDEN_PG_HOST_PARAMS = new Set(['host', 'hostaddr']);
const TRAILING_SLASHES_PATTERN = /\/+$/;
const TRUTHY_FLAG_VALUES = new Set(['true', '1', 'yes', 'on']);

export class DevCliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DevCliError';
  }
}

export interface DiscoveredEnvEntry {
  name: string;
  fileName: string;
  filePath: string;
  vars: Record<string, string>;
}

export interface ParsedDevCliOptions {
  api: boolean;
  admin: boolean;
  main: boolean;
  all: boolean;
  env: string;
  reset: boolean;
  noGateway: boolean;
  verbose: boolean;
}

export interface TargetPlan {
  apps: Array<DevAppName>;
  env: DevEnvName;
  reset: boolean;
  verbose: boolean;
}

export interface DevPorts {
  api: number;
  admin: number;
  main: number;
  db: number;
  redis: number;
}

export interface ResolvedDevProfile {
  repoRoot: string;
  plan: TargetPlan;
  envSourceLabel: string;
  useGateway: boolean;
  needsDockerPostgres: boolean;
  needsDockerRedis: boolean;
  canAutoMigrateAndSeed: boolean;
  isLocalDb: boolean;
  isRemoteMode: boolean;
  expectsExternalLocalApi: boolean;
  ports: DevPorts;
  databaseUrl?: string;
  localStorageDir: string;
  storageDriver: string;
  localMailDir: string;
  mailDriver: string;
  apiEnv: Record<string, string>;
  adminEnv: Record<string, string>;
  mainEnv: Record<string, string>;
  urls: {
    admin: string;
    api: string;
    docs: string;
    main: string;
  };
  proxyTargets: {
    admin?: string;
    main?: string;
  };
  remoteSummary?: {
    dbHost?: string;
    cosBucket?: string;
    adminApiUrl?: string;
    mainApiUrl?: string;
  };
}

export interface ResolveDevProfileInput {
  repoRoot: string;
  plan: TargetPlan;
  containerRuntime: ContainerRuntime;
  orbstackHttpsEnabled?: boolean;
  noGateway?: boolean;
  envFileVars?: Record<string, string> | null;
}

const stripTrailingSlashes = (value: string): string => value.replace(TRAILING_SLASHES_PATTERN, '');

const normalizeHostname = (rawHostname: string): string => {
  const lower = rawHostname.trim().toLowerCase();
  return lower.startsWith('[') && lower.endsWith(']') ? lower.slice(1, -1) : lower;
};

const parsePort = (raw: string | undefined, fallback: number): number => {
  const value = nonEmptyEnv(raw);
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) {
    throw new DevCliError(`Invalid port: ${raw}`);
  }
  return parsed;
};

const parseHttpUrl = (rawUrl: string, keyName: string): string => {
  const normalized = stripTrailingSlashes(rawUrl.trim());
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('invalid protocol');
    }
    return normalized;
  } catch {
    throw new DevCliError(`Invalid ${keyName}: "${rawUrl}" (expected http:// or https://)`);
  }
};

const parseOriginIfHttp = (rawUrl: string | undefined): string | undefined => {
  const trimmed = nonEmptyEnv(rawUrl);
  if (trimmed === undefined) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return undefined;
    }
    return parsed.origin;
  } catch {
    return undefined;
  }
};

export const redactUrlHost = (rawUrl: string): string => {
  try {
    const parsed = new URL(rawUrl);
    return parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
  } catch {
    return '<invalid-url>';
  }
};

const mergeCsvTokens = (existing: string | undefined, additions: ReadonlyArray<string>): string => {
  const tokens: Array<string> = [];
  const seen = new Set<string>();
  const append = (rawToken: string): void => {
    const trimmed = rawToken.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) return;
    seen.add(trimmed);
    tokens.push(trimmed);
  };
  if (existing !== undefined) {
    for (const part of existing.split(',')) {
      append(part);
    }
  }
  for (const item of additions) {
    append(item);
  }
  return tokens.join(',');
};

const pickEnvByPrefixes = (
  source: Record<string, string>,
  prefixes: ReadonlyArray<string>,
): Record<string, string> => {
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (prefixes.some((prefix) => key.startsWith(prefix))) {
      result[key] = value;
    }
  }
  return result;
};

const isIgnoredByDev = (vars: Record<string, string>): boolean => {
  const raw = nonEmptyEnv(vars.MOELIAN_DEV_IGNORE)?.toLowerCase();
  return raw !== undefined && TRUTHY_FLAG_VALUES.has(raw);
};

export const isManagedChildEnvKey = (key: string): boolean =>
  MANAGED_ENV_EXACT_KEYS.has(key) || MANAGED_ENV_PREFIXES.some((prefix) => key.startsWith(prefix));

export const isValidDevEnvName = (name: string): boolean => ENV_NAME_PATTERN.test(name);

export const resolveEnvFileName = (envName: DevEnvName): string | null => {
  if (envName === 'mock') return null;
  if (envName === 'env') return '.env';
  return `.env.${envName}.local`;
};

/** 扫描仓库根 .env 与全部 .env.<name>.local，自动发现可用环境（不含 mock 保留档位）。 */
export const discoverEnvFiles = (repoRoot: string): Array<DiscoveredEnvEntry> => {
  const entries: Array<DiscoveredEnvEntry> = [];

  const dotEnvPath = resolve(repoRoot, '.env');
  if (existsSync(dotEnvPath)) {
    const vars = loadEnvFileIfExists(dotEnvPath);
    if (vars !== null && !isIgnoredByDev(vars)) {
      entries.push({ name: 'env', fileName: '.env', filePath: dotEnvPath, vars });
    }
  }

  let fileNames: Array<string>;
  try {
    fileNames = readdirSync(repoRoot).toSorted((a, b) => a.localeCompare(b));
  } catch {
    return entries;
  }

  for (const fileName of fileNames) {
    const match = NAMED_ENV_FILE_PATTERN.exec(fileName);
    const name = match?.[1];
    if (name === undefined || RESERVED_DISCOVERED_ENV_NAMES.has(name)) {
      continue;
    }
    const filePath = resolve(repoRoot, fileName);
    const vars = loadEnvFileIfExists(filePath);
    if (vars !== null && !isIgnoredByDev(vars)) {
      entries.push({ name, fileName, filePath, vars });
    }
  }

  return entries;
};

export const isRemoteHttpUrl = (rawUrl: string): boolean => {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = normalizeHostname(parsed.hostname);
    return host.length > 0 && !LOOPBACK_HOSTS.has(host) && !host.endsWith('.orb.local');
  } catch {
    return false;
  }
};

export const isComposeManagedPostgresUrl = (
  rawUrl: string,
  composePort: number = DEFAULT_LOCAL_DB_PORT,
): boolean => {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
      return false;
    }
    for (const key of parsed.searchParams.keys()) {
      if (FORBIDDEN_PG_HOST_PARAMS.has(key.trim().toLowerCase())) {
        return false;
      }
    }
    const host = normalizeHostname(parsed.hostname);
    const port = parsed.port ? Number(parsed.port) : 5432;
    return (
      LOOPBACK_HOSTS.has(host) &&
      port === composePort &&
      parsed.username === 'moelian' &&
      parsed.pathname === '/moelian'
    );
  } catch {
    return false;
  }
};

export const isComposeManagedRedisUrl = (
  rawUrl: string,
  composePort: number = DEFAULT_LOCAL_REDIS_PORT,
): boolean => {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'redis:') {
      return false;
    }
    const host = normalizeHostname(parsed.hostname);
    const port = parsed.port ? Number(parsed.port) : 6379;
    return LOOPBACK_HOSTS.has(host) && port === composePort;
  } catch {
    return false;
  }
};

export const resolveConfiguredPorts = (envVars: Record<string, string> = {}): DevPorts => ({
  api: parsePort(envVars.API_PORT, DEFAULT_PORTS.api),
  admin: parsePort(envVars.ADMIN_PORT, DEFAULT_PORTS.admin),
  main: parsePort(envVars.MAIN_PORT, DEFAULT_PORTS.main),
  db: parsePort(envVars.MOELIAN_DB_PORT, DEFAULT_PORTS.db),
  redis: parsePort(envVars.MOELIAN_REDIS_PORT, DEFAULT_PORTS.redis),
});

export const hasExplicitAppFlags = (rawArgv: Array<string>): boolean =>
  rawArgv.some(
    (token) => token === '--api' || token === '--admin' || token === '--main' || token === '--all',
  );

/** 归一化并校验用户 CLI 参数，拒绝旧版耦合参数与未知选项。 */
export const normalizeDevArgv = (rawArgv: Array<string>): Array<string> => {
  if (rawArgv.length > 0 && rawArgv[0] !== undefined && SUBCOMMANDS.has(rawArgv[0])) {
    const extra = rawArgv.slice(1).filter((token) => token !== '-h' && token !== '--help');
    if (extra.length > 0) {
      throw new DevCliError(
        `Subcommand "${rawArgv[0]}" does not accept extra arguments: ${extra.join(' ')}`,
      );
    }
    return [...rawArgv];
  }

  const normalized: Array<string> = [];
  for (let i = 0; i < rawArgv.length; i += 1) {
    const token = rawArgv[i];
    if (token === undefined) continue;

    if (token === '--no-api') {
      throw new DevCliError(
        'Option "--no-api" was removed: pass only the apps you want (e.g. "pnpm dev --admin" or "pnpm dev --main -e <name>")',
      );
    }
    if (token.startsWith('--api=')) {
      throw new DevCliError(
        'Option "--api=<target>" was removed: select apps and env separately (e.g. "pnpm dev --admin -e <name>" or "pnpm dev --api --admin")',
      );
    }
    if (token === '--api') {
      const next = rawArgv[i + 1];
      if (next !== undefined && !next.startsWith('-')) {
        throw new DevCliError(
          `Option "--api ${next}" was removed: select apps and env separately (e.g. "pnpm dev --admin -e ${next}" or "pnpm dev --api --admin")`,
        );
      }
      normalized.push('--api');
      continue;
    }
    if (token === '--no-gateway') {
      normalized.push('--skip-gateway');
      continue;
    }
    if (token === '-v') {
      normalized.push('--verbose');
      continue;
    }
    if (token === '--env' || token === '-e') {
      const next = rawArgv[i + 1];
      if (next === undefined || next.startsWith('-')) {
        throw new DevCliError('Missing value for --env (expected: mock, env, or <name>)');
      }
      normalized.push(`--env=${next}`);
      i += 1;
      continue;
    }
    if (token.startsWith('--env=')) {
      normalized.push(token);
      continue;
    }
    if (token.startsWith('-e=')) {
      normalized.push(`--env=${token.slice('-e='.length)}`);
      continue;
    }
    if (KNOWN_BOOLEAN_FLAGS.has(token)) {
      normalized.push(token);
      continue;
    }
    throw new DevCliError(`Unknown option: "${token}" (run "pnpm dev --help" for usage)`);
  }
  return normalized;
};

export const resolveTargetPlan = (options: ParsedDevCliOptions): TargetPlan => {
  const normalizedEnv = options.env.trim().toLowerCase();
  if (!isValidDevEnvName(normalizedEnv)) {
    throw new DevCliError(
      `Invalid --env value: "${options.env}" (expected lowercase letters, digits, or hyphens)`,
    );
  }

  const apps: Array<DevAppName> = [];
  if (options.all || options.api) apps.push('api');
  if (options.all || options.admin) apps.push('admin');
  if (options.all || options.main) apps.push('main');

  if (apps.length === 0) {
    throw new DevCliError('No app selected (pass --api, --admin, --main, or --all)');
  }
  if (options.reset && !apps.includes('api')) {
    throw new DevCliError('--reset requires --api (local database is managed with api)');
  }

  return {
    apps,
    env: normalizedEnv,
    reset: options.reset,
    verbose: options.verbose,
  };
};

export const resolveDevProfile = (input: ResolveDevProfileInput): ResolvedDevProfile => {
  const { repoRoot, plan, containerRuntime } = input;
  const isMock = plan.env === 'mock';
  const hasLocalApi = plan.apps.includes('api');
  const envFileName = resolveEnvFileName(plan.env);

  let envVars: Record<string, string> = {};
  if (!isMock) {
    if (input.envFileVars === null || input.envFileVars === undefined) {
      const hint =
        envFileName === '.env'
          ? 'run: cp .env.example .env, or omit -e for zero-config mock'
          : `create ${envFileName} or run "pnpm dev" to list discovered environments`;
      throw new DevCliError(`Missing ${envFileName} (${hint})`);
    }
    envVars = { ...input.envFileVars };
  }

  const envSourceLabel = isMock ? 'mock (ignores .env*)' : (envFileName ?? plan.env);
  const ports = resolveConfiguredPorts(envVars);
  const localStorageDir = resolveLocalStorageDir(repoRoot, envVars);
  const localMailDir = resolveLocalMailDir(repoRoot, envVars);

  let databaseUrl: string | undefined;
  let needsDockerPostgres = false;
  let isLocalDb = isMock;
  if (hasLocalApi) {
    if (isMock) {
      databaseUrl = buildDefaultLocalDatabaseUrl(ports.db);
      needsDockerPostgres = true;
      isLocalDb = true;
    } else {
      const rawDatabaseUrl = nonEmptyEnv(envVars.DATABASE_URL);
      if (rawDatabaseUrl === undefined) {
        throw new DevCliError(
          `Missing DATABASE_URL in ${envSourceLabel} (or omit --api for frontend-only mode)`,
        );
      }
      databaseUrl = rawDatabaseUrl;
      isLocalDb = isLocalDatabaseUrl(rawDatabaseUrl);
      needsDockerPostgres = isComposeManagedPostgresUrl(rawDatabaseUrl, ports.db);
    }
  }

  const canAutoMigrateAndSeed = hasLocalApi && isLocalDb;
  if (plan.reset && !canAutoMigrateAndSeed) {
    throw new DevCliError('Refusing --reset on non-local database');
  }

  const rawRedisUrl = hasLocalApi ? nonEmptyEnv(envVars.REDIS_URL) : undefined;
  const needsDockerRedis =
    rawRedisUrl !== undefined && isComposeManagedRedisUrl(rawRedisUrl, ports.redis);

  let adminExternalApiUrl: string | undefined;
  let mainExternalApiUrl: string | undefined;
  let adminUsesRemoteProxy = false;
  let mainUsesRemoteProxy = false;

  if (!hasLocalApi) {
    if (plan.apps.includes('admin')) {
      const rawAdminApi = nonEmptyEnv(envVars.VITE_API_BASE_URL);
      if (!isMock && rawAdminApi === undefined) {
        throw new DevCliError(
          `Missing VITE_API_BASE_URL in ${envSourceLabel} (or include --api to start local API)`,
        );
      }
      adminExternalApiUrl =
        rawAdminApi !== undefined
          ? parseHttpUrl(rawAdminApi, 'VITE_API_BASE_URL')
          : `http://127.0.0.1:${ports.api}`;
      adminUsesRemoteProxy = isRemoteHttpUrl(adminExternalApiUrl);
    }

    if (plan.apps.includes('main')) {
      const rawMainApi = nonEmptyEnv(envVars.NUXT_PUBLIC_API_BASE_URL);
      if (!isMock && rawMainApi === undefined) {
        throw new DevCliError(
          `Missing NUXT_PUBLIC_API_BASE_URL in ${envSourceLabel} (or include --api to start local API)`,
        );
      }
      mainExternalApiUrl =
        rawMainApi !== undefined
          ? parseHttpUrl(rawMainApi, 'NUXT_PUBLIC_API_BASE_URL')
          : `http://localhost:${ports.api}`;
      mainUsesRemoteProxy = isRemoteHttpUrl(mainExternalApiUrl);
    }
  }

  const anyRemoteFrontendProxy = adminUsesRemoteProxy || mainUsesRemoteProxy;
  const useGateway =
    !anyRemoteFrontendProxy &&
    containerRuntime === 'orbstack' &&
    (input.orbstackHttpsEnabled ?? true) &&
    !(input.noGateway ?? false);

  const localApiUrl = useGateway ? ORBSTACK_DOMAINS.api : `http://localhost:${ports.api}`;
  const urls = {
    admin: useGateway ? ORBSTACK_DOMAINS.admin : `http://localhost:${ports.admin}`,
    api: hasLocalApi ? localApiUrl : (adminExternalApiUrl ?? mainExternalApiUrl ?? localApiUrl),
    docs: `${localApiUrl}/docs`,
    main: useGateway ? ORBSTACK_DOMAINS.main : `http://localhost:${ports.main}`,
  };

  const devMainCorsOrigins = useGateway
    ? [ORBSTACK_DOMAINS.main, `http://localhost:${ports.main}`]
    : [`http://localhost:${ports.main}`];
  const devAdminCorsOrigins = useGateway
    ? [ORBSTACK_DOMAINS.admin, `http://localhost:${ports.admin}`]
    : [`http://localhost:${ports.admin}`];

  const apiEnv: Record<string, string> = {
    ...envVars,
    MOELIAN_SKIP_DOTENV: 'true',
    MOELIAN_DEV_ORCHESTRATED: 'true',
    NODE_ENV: nonEmptyEnv(envVars.NODE_ENV) ?? 'development',
    API_HOST: useGateway ? '0.0.0.0' : (nonEmptyEnv(envVars.API_HOST) ?? '127.0.0.1'),
    API_PORT: String(ports.api),
    API_TRUST_PROXY: useGateway
      ? mergeCsvTokens(envVars.API_TRUST_PROXY, ['loopback', 'linklocal', 'uniquelocal'])
      : (nonEmptyEnv(envVars.API_TRUST_PROXY) ?? 'loopback'),
    AUTH_COOKIE_SECURE: nonEmptyEnv(envVars.AUTH_COOKIE_SECURE) ?? 'auto',
    MAIN_ALLOWED_ORIGINS: mergeCsvTokens(
      nonEmptyEnv(envVars.MAIN_ALLOWED_ORIGINS) ?? nonEmptyEnv(envVars.CORS_ALLOWED_ORIGINS),
      devMainCorsOrigins,
    ),
    ADMIN_ALLOWED_ORIGINS: mergeCsvTokens(
      nonEmptyEnv(envVars.ADMIN_ALLOWED_ORIGINS) ?? nonEmptyEnv(envVars.CORS_ALLOWED_ORIGINS),
      devAdminCorsOrigins,
    ),
    DOCS_ENABLED: nonEmptyEnv(envVars.DOCS_ENABLED) ?? 'true',
    CRON_ENABLED: nonEmptyEnv(envVars.CRON_ENABLED) ?? 'false',
    LOG_LEVEL: plan.verbose ? 'debug' : (nonEmptyEnv(envVars.LOG_LEVEL) ?? 'info'),
    LOG_FORMAT: nonEmptyEnv(envVars.LOG_FORMAT) ?? 'pretty',
  };
  delete apiEnv.CORS_ALLOWED_ORIGINS;

  if (useGateway) {
    apiEnv.API_PUBLIC_URL = ORBSTACK_DOMAINS.api;
  }
  if (databaseUrl !== undefined) {
    apiEnv.DATABASE_URL = databaseUrl;
  }
  if (isMock) {
    apiEnv.JWT_SECRET = DEFAULT_LOCAL_JWT_SECRET;
    apiEnv.STORAGE_DRIVER = 'local';
    apiEnv.MAIL_DRIVER = 'file';
  }
  if ((apiEnv.STORAGE_DRIVER ?? 'cos').toLowerCase() === 'local') {
    apiEnv.LOCAL_STORAGE_DIR = localStorageDir;
  }
  if ((apiEnv.MAIL_DRIVER ?? 'disabled').toLowerCase() === 'file') {
    apiEnv.MAIL_FILE_DIR = localMailDir;
  }

  const isRemoteMode = (hasLocalApi && !isLocalDb) || anyRemoteFrontendProxy;
  const resolvedBadge =
    nonEmptyEnv(envVars.VITE_DEV_ENV_BADGE) ??
    (isRemoteMode ? (plan.env === 'env' ? 'remote' : plan.env) : undefined);

  const adminEnv: Record<string, string> = {
    ...pickEnvByPrefixes(envVars, ['VITE_', 'ADMIN_']),
    ADMIN_DEV_PORT: String(ports.admin),
    VITE_MAIN_SITE_URL: urls.main,
  };
  delete adminEnv.ADMIN_ALLOWED_ORIGINS;
  if (hasLocalApi) {
    adminEnv.ADMIN_DEV_API_PROXY_TARGET = `http://127.0.0.1:${ports.api}`;
    if (useGateway) {
      adminEnv.ADMIN_DEV_HOST = '0.0.0.0';
      adminEnv.ADMIN_DEV_HMR_CLIENT_PORT = '443';
      adminEnv.VITE_API_BASE_URL = ORBSTACK_DOMAINS.api;
    } else {
      delete adminEnv.VITE_API_BASE_URL;
    }
  } else if (adminUsesRemoteProxy && adminExternalApiUrl !== undefined) {
    // 远端 API 经 Vite 同源 /api 代理转发，规避跨站 SameSite=Lax Refresh Cookie 丢失与远端 CORS 配置依赖。
    adminEnv.ADMIN_DEV_API_PROXY_TARGET = adminExternalApiUrl;
    delete adminEnv.VITE_API_BASE_URL;
  } else if (useGateway) {
    adminEnv.ADMIN_DEV_HOST = '0.0.0.0';
    adminEnv.ADMIN_DEV_HMR_CLIENT_PORT = '443';
    adminEnv.ADMIN_DEV_API_PROXY_TARGET = `http://127.0.0.1:${ports.api}`;
    adminEnv.VITE_API_BASE_URL = nonEmptyEnv(envVars.VITE_API_BASE_URL) ?? ORBSTACK_DOMAINS.api;
  } else {
    adminEnv.ADMIN_DEV_API_PROXY_TARGET = adminExternalApiUrl ?? `http://127.0.0.1:${ports.api}`;
    delete adminEnv.VITE_API_BASE_URL;
  }
  if (resolvedBadge !== undefined) {
    adminEnv.VITE_DEV_ENV_BADGE = resolvedBadge;
  }

  const mainEnv: Record<string, string> = {
    ...pickEnvByPrefixes(envVars, ['NUXT_', 'MAIN_']),
    PORT: String(ports.main),
    HOST: useGateway ? '0.0.0.0' : '127.0.0.1',
    NUXT_PUBLIC_SITE_URL: urls.main,
  };
  delete mainEnv.MAIN_ALLOWED_ORIGINS;
  if (hasLocalApi) {
    mainEnv.NUXT_PUBLIC_API_BASE_URL = localApiUrl;
    mainEnv.NUXT_API_INTERNAL_BASE_URL = `http://127.0.0.1:${ports.api}`;
    delete mainEnv.MAIN_DEV_API_PROXY_TARGET;
    delete mainEnv.MAIN_DEV_API_PROXY_ORIGIN;
  } else if (mainUsesRemoteProxy && mainExternalApiUrl !== undefined) {
    // 客户端请求经 Nitro 开发态 /api 同源代理转发，免改远端 CORS 白名单；SSR 直接调用远端地址。
    mainEnv.MAIN_DEV_API_PROXY_TARGET = mainExternalApiUrl;
    mainEnv.NUXT_PUBLIC_API_BASE_URL = '/api';
    mainEnv.NUXT_API_INTERNAL_BASE_URL =
      nonEmptyEnv(envVars.NUXT_API_INTERNAL_BASE_URL) ?? mainExternalApiUrl;
    const explicitProxyOrigin = parseOriginIfHttp(envVars.MAIN_DEV_API_PROXY_ORIGIN);
    const rawSiteUrl = nonEmptyEnv(envVars.NUXT_PUBLIC_SITE_URL);
    const derivedSiteOrigin =
      rawSiteUrl !== undefined && isRemoteHttpUrl(rawSiteUrl)
        ? parseOriginIfHttp(rawSiteUrl)
        : undefined;
    const devApiProxyOrigin = explicitProxyOrigin ?? derivedSiteOrigin;
    if (devApiProxyOrigin !== undefined) {
      mainEnv.MAIN_DEV_API_PROXY_ORIGIN = devApiProxyOrigin;
    } else {
      delete mainEnv.MAIN_DEV_API_PROXY_ORIGIN;
    }
  } else {
    mainEnv.NUXT_PUBLIC_API_BASE_URL = nonEmptyEnv(envVars.NUXT_PUBLIC_API_BASE_URL) ?? localApiUrl;
    mainEnv.NUXT_API_INTERNAL_BASE_URL =
      nonEmptyEnv(envVars.NUXT_API_INTERNAL_BASE_URL) ?? `http://127.0.0.1:${ports.api}`;
    delete mainEnv.MAIN_DEV_API_PROXY_TARGET;
    delete mainEnv.MAIN_DEV_API_PROXY_ORIGIN;
  }
  if (useGateway) {
    mainEnv.MAIN_DEV_HMR_CLIENT_PORT = '443';
  }

  const proxyTargets = {
    ...(adminUsesRemoteProxy && adminExternalApiUrl !== undefined
      ? { admin: adminExternalApiUrl }
      : {}),
    ...(mainUsesRemoteProxy && mainExternalApiUrl !== undefined
      ? { main: mainExternalApiUrl }
      : {}),
  };

  const remoteSummary = isRemoteMode
    ? {
        ...(hasLocalApi && databaseUrl ? { dbHost: redactUrlHost(databaseUrl) } : {}),
        ...(hasLocalApi && nonEmptyEnv(apiEnv.COS_BUCKET)
          ? { cosBucket: nonEmptyEnv(apiEnv.COS_BUCKET) }
          : {}),
        ...(proxyTargets.admin ? { adminApiUrl: proxyTargets.admin } : {}),
        ...(proxyTargets.main ? { mainApiUrl: proxyTargets.main } : {}),
      }
    : undefined;

  return {
    repoRoot,
    plan,
    envSourceLabel,
    useGateway,
    needsDockerPostgres,
    needsDockerRedis,
    canAutoMigrateAndSeed,
    isLocalDb,
    isRemoteMode,
    expectsExternalLocalApi: !hasLocalApi && !anyRemoteFrontendProxy,
    ports,
    databaseUrl,
    localStorageDir,
    storageDriver: (apiEnv.STORAGE_DRIVER ?? 'cos').toLowerCase(),
    localMailDir,
    mailDriver: (apiEnv.MAIL_DRIVER ?? 'disabled').toLowerCase(),
    apiEnv,
    adminEnv,
    mainEnv,
    urls,
    proxyTargets,
    remoteSummary,
  };
};
