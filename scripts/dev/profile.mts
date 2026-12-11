import {
  assertLocalDatabaseUrl,
  buildDefaultLocalDatabaseUrl,
  DEFAULT_LOCAL_DB_PORT,
} from '@moelian/db/local-guard';

import { nonEmptyEnv, resolveLocalStorageDir } from '../local-env.mts';
import type { ContainerRuntime } from './runtime.mts';

export type DevEnvName = 'local' | 'sit';
export type DevAppName = 'api' | 'admin' | 'main';
type DevApiMode = 'local' | 'sit' | 'none';

export const DEFAULT_LOCAL_JWT_SECRET = 'moelian-local-dev-jwt-secret-0123456789abcdef';
const DEFAULT_PORTS = Object.freeze({
  api: 3001,
  admin: 5173,
  main: 3000,
  db: DEFAULT_LOCAL_DB_PORT,
});

export const ORBSTACK_DOMAINS = Object.freeze({
  main: 'https://moelian.orb.local',
  admin: 'https://admin.moelian.orb.local',
  api: 'https://api.moelian.orb.local',
});

export const MANAGED_CHILD_ENV_KEYS = [
  'MOELIAN_SKIP_DOTENV',
  'API_HOST',
  'API_PORT',
  'API_PUBLIC_URL',
  'API_TRUST_PROXY',
  'AUTH_COOKIE_DOMAIN',
  'AUTH_COOKIE_SECURE',
  'CORS_ALLOWED_ORIGINS',
  'REDIS_URL',
  'MAIL_DRIVER',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASSWORD',
  'MAIL_FROM',
  'DATABASE_URL',
  'JWT_SECRET',
  'NUXT_APP_SECRET',
  'STORAGE_DRIVER',
  'LOCAL_STORAGE_DIR',
  'LOCAL_STORAGE_PUBLIC_BASE_URL',
  'COS_SECRET_ID',
  'COS_SECRET_KEY',
  'COS_BUCKET',
  'COS_REGION',
  'COS_URL',
  'COS_DOMAIN',
  'NUXT_STORAGE_COS_SECRET_ID',
  'NUXT_STORAGE_COS_SECRET_KEY',
  'NUXT_STORAGE_COS_BUCKET',
  'NUXT_STORAGE_COS_REGION',
  'NUXT_STORAGE_COS_URL',
  'NUXT_STORAGE_COS_DOMAIN',
  'ADMIN_DEV_HOST',
  'ADMIN_DEV_PORT',
  'ADMIN_DEV_HMR_CLIENT_PORT',
  'ADMIN_DEV_API_PROXY_TARGET',
  'VITE_API_BASE_URL',
  'VITE_MAIN_SITE_URL',
  'VITE_DEV_ENV_BADGE',
  'NUXT_PUBLIC_SITE_URL',
  'NUXT_PUBLIC_API_BASE_URL',
  'NUXT_API_INTERNAL_BASE_URL',
  'MAIN_DEV_HMR_CLIENT_PORT',
] as const;

const REQUIRED_SIT_DB_ENV_KEYS = [
  'DATABASE_URL',
  'JWT_SECRET',
  'COS_SECRET_ID',
  'COS_SECRET_KEY',
  'COS_BUCKET',
  'COS_REGION',
  'COS_URL',
] as const;

const KNOWN_BOOLEAN_FLAGS = new Set([
  '--admin',
  '--main',
  '--no-api',
  '--reset',
  '--no-gateway',
  '--verbose',
  '-h',
  '--help',
]);
const SUBCOMMANDS = new Set(['down', 'doctor']);
const TRAILING_SLASHES_PATTERN = /\/+$/;

export class DevCliError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DevCliError';
  }
}

export interface ParsedDevCliOptions {
  admin: boolean;
  api: boolean;
  main: boolean;
  apiTarget?: string;
  noApi: boolean;
  env: string;
  reset: boolean;
  noGateway: boolean;
  verbose: boolean;
}

export interface TargetPlan {
  apps: Array<DevAppName>;
  apiMode: DevApiMode;
  env: DevEnvName;
  needsLocalDb: boolean;
  reset: boolean;
  verbose: boolean;
}

export interface DevPorts {
  api: number;
  admin: number;
  main: number;
  db: number;
}

export interface ResolvedDevProfile {
  repoRoot: string;
  plan: TargetPlan;
  useGateway: boolean;
  needsDockerPostgres: boolean;
  usesExternalLocalDb: boolean;
  ports: DevPorts;
  databaseUrl?: string;
  localStorageDir: string;
  apiEnv: Record<string, string>;
  adminEnv: Record<string, string>;
  mainEnv: Record<string, string>;
  urls: {
    admin: string;
    api: string;
    docs: string;
    main: string;
  };
  sitSummary?: {
    dbHost?: string;
    cosBucket?: string;
    apiUrl?: string;
  };
}

export interface ResolveDevProfileInput {
  repoRoot: string;
  plan: TargetPlan;
  containerRuntime: ContainerRuntime;
  orbstackHttpsEnabled?: boolean;
  noGateway?: boolean;
  localEnvOverrides?: Record<string, string> | null;
  sitEnvVars?: Record<string, string> | null;
}

const parsePort = (raw: string | undefined, fallback: number): number => {
  const value = nonEmptyEnv(raw);
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65_535) {
    throw new DevCliError(`Invalid port: ${raw}`);
  }
  return parsed;
};

const redactHost = (rawUrl: string): string => {
  try {
    const parsed = new URL(rawUrl);
    return parsed.port ? `${parsed.hostname}:${parsed.port}` : parsed.hostname;
  } catch {
    return '<invalid-url>';
  }
};

export const resolveConfiguredPorts = (localOverrides: Record<string, string> = {}): DevPorts => ({
  api: parsePort(localOverrides.API_PORT, DEFAULT_PORTS.api),
  admin: parsePort(localOverrides.ADMIN_PORT, DEFAULT_PORTS.admin),
  main: parsePort(localOverrides.MAIN_PORT, DEFAULT_PORTS.main),
  db: parsePort(localOverrides.MOELIAN_DB_PORT, DEFAULT_PORTS.db),
});

/** 归一化并校验用户 CLI 参数（含 --api [local|sit]、--no-api、--no-gateway），拒绝未知选项。 */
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
      normalized.push('--skip-api');
      continue;
    }
    if (token === '--no-gateway') {
      normalized.push('--skip-gateway');
      continue;
    }
    if (token === '--api') {
      const next = rawArgv[i + 1];
      if (next !== undefined && !next.startsWith('-')) {
        normalized.push(`--api-target=${next}`);
        i += 1;
      } else {
        normalized.push('--api-app');
      }
      continue;
    }
    if (token.startsWith('--api=')) {
      normalized.push(`--api-target=${token.slice('--api='.length)}`);
      continue;
    }
    if (token === '--env') {
      const next = rawArgv[i + 1];
      if (next === undefined || next.startsWith('-')) {
        throw new DevCliError('Missing value for --env (expected: local | sit)');
      }
      normalized.push(`--env=${next}`);
      i += 1;
      continue;
    }
    if (token.startsWith('--env=')) {
      normalized.push(token);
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
  if (options.env !== 'local' && options.env !== 'sit') {
    throw new DevCliError(`Invalid --env value: "${options.env}" (expected: local | sit)`);
  }
  const env: DevEnvName = options.env;
  if (
    options.apiTarget !== undefined &&
    options.apiTarget !== 'local' &&
    options.apiTarget !== 'sit'
  ) {
    throw new DevCliError(`Invalid --api target: "${options.apiTarget}" (expected: local | sit)`);
  }
  if (options.noApi && (options.api || options.apiTarget !== undefined)) {
    throw new DevCliError('Conflicting options: --no-api cannot be combined with --api');
  }

  if (env === 'sit' && options.reset) {
    throw new DevCliError('Refusing --reset with --env sit (allowed with --env local only)');
  }
  if (options.apiTarget === 'sit' && options.reset) {
    throw new DevCliError('Refusing --reset with --api sit');
  }
  if (options.apiTarget === 'sit' && !options.admin && !options.main) {
    throw new DevCliError('--api sit requires --admin or --main');
  }

  let apiMode: DevApiMode = 'local';
  if (options.apiTarget === 'sit') {
    apiMode = 'sit';
  } else if (options.noApi) {
    apiMode = 'none';
  }

  const apps: Array<DevAppName> = [];
  const wantsLocalApi =
    options.api ||
    options.apiTarget === 'local' ||
    ((options.admin || options.main) && apiMode === 'local');
  if (wantsLocalApi) {
    apps.push('api');
  }
  if (options.admin) {
    apps.push('admin');
  }
  if (options.main) {
    apps.push('main');
  }

  if (apps.length === 0) {
    throw new DevCliError('No target specified (pass --admin, --api, or --main)');
  }

  return {
    apps,
    apiMode,
    env,
    needsLocalDb: apps.includes('api') && env === 'local',
    reset: options.reset,
    verbose: options.verbose,
  };
};

export const resolveDevProfile = (input: ResolveDevProfileInput): ResolvedDevProfile => {
  const { repoRoot, plan, containerRuntime } = input;
  const localOverrides = input.localEnvOverrides ?? {};
  const sitVars = input.sitEnvVars ?? null;

  const ports = resolveConfiguredPorts(localOverrides);
  const localStorageDir = resolveLocalStorageDir(repoRoot, localOverrides);

  // 仅 OrbStack 且启用 HTTPS 且非 --api sit 纯前端模式时挂载绿锁 Caddy 网关。
  const useGateway =
    containerRuntime === 'orbstack' &&
    (input.orbstackHttpsEnabled ?? true) &&
    !(input.noGateway ?? false) &&
    plan.apiMode !== 'sit';

  const sitApiUrl = nonEmptyEnv(sitVars?.SIT_API_URL)?.replace(TRAILING_SLASHES_PATTERN, '');
  if (plan.apiMode === 'sit') {
    if (sitVars === null || sitApiUrl === undefined) {
      throw new DevCliError(
        'Missing SIT_API_URL in .env.sit.local (run: cp .env.sit.example .env.sit.local)',
      );
    }
    try {
      const parsed = new URL(sitApiUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('invalid protocol');
      }
    } catch {
      throw new DevCliError(`Invalid SIT_API_URL: "${sitApiUrl}" (expected http:// or https://)`);
    }
  }

  let databaseUrl: string | undefined;
  let usesExternalLocalDb = false;
  let needsDockerPostgres = false;
  let sitSummary: ResolvedDevProfile['sitSummary'];

  if (plan.apiMode === 'sit') {
    sitSummary = { apiUrl: sitApiUrl };
  } else if (plan.env === 'sit') {
    if (sitVars === null) {
      throw new DevCliError('Missing .env.sit.local (run: cp .env.sit.example .env.sit.local)');
    }
    const missing = REQUIRED_SIT_DB_ENV_KEYS.filter(
      (key) => nonEmptyEnv(sitVars[key]) === undefined,
    );
    if (missing.length > 0) {
      throw new DevCliError(`Missing required keys in .env.sit.local: ${missing.join(', ')}`);
    }
    databaseUrl = nonEmptyEnv(sitVars.DATABASE_URL);
    sitSummary = {
      dbHost: databaseUrl ? redactHost(databaseUrl) : undefined,
      cosBucket: nonEmptyEnv(sitVars.COS_BUCKET),
    };
  } else if (plan.needsLocalDb) {
    const customLocalDbUrl = nonEmptyEnv(localOverrides.DATABASE_URL);
    if (customLocalDbUrl !== undefined) {
      databaseUrl = assertLocalDatabaseUrl(customLocalDbUrl, 'local dev (--env local)');
      usesExternalLocalDb = true;
    } else {
      needsDockerPostgres = true;
      // 统一走 compose.yaml 发布的 127.0.0.1 IPv4 端口，避免 Prisma 引擎解析 *.orb.local 双栈地址失败。
      databaseUrl = buildDefaultLocalDatabaseUrl(ports.db);
    }
  }

  const urls = {
    admin: useGateway ? ORBSTACK_DOMAINS.admin : `http://localhost:${ports.admin}`,
    api:
      plan.apiMode === 'sit' && sitApiUrl !== undefined
        ? sitApiUrl
        : useGateway
          ? ORBSTACK_DOMAINS.api
          : `http://localhost:${ports.api}`,
    docs: `${useGateway ? ORBSTACK_DOMAINS.api : `http://localhost:${ports.api}`}/docs`,
    main: useGateway ? ORBSTACK_DOMAINS.main : `http://localhost:${ports.main}`,
  };

  const apiEnv: Record<string, string> = {
    MOELIAN_SKIP_DOTENV: 'true',
    NODE_ENV: 'development',
    API_HOST: useGateway ? '0.0.0.0' : '127.0.0.1',
    API_PORT: String(ports.api),
    API_TRUST_PROXY: useGateway ? 'loopback,linklocal,uniquelocal' : 'loopback',
    AUTH_COOKIE_SECURE: 'auto',
    CORS_ALLOWED_ORIGINS: useGateway
      ? [
          ORBSTACK_DOMAINS.admin,
          ORBSTACK_DOMAINS.main,
          `http://localhost:${ports.admin}`,
          `http://localhost:${ports.main}`,
        ].join(',')
      : [`http://localhost:${ports.admin}`, `http://localhost:${ports.main}`].join(','),
    DOCS_ENABLED: nonEmptyEnv(localOverrides.DOCS_ENABLED) ?? 'true',
    CRON_ENABLED: nonEmptyEnv(localOverrides.CRON_ENABLED) ?? 'false',
    LOG_LEVEL: plan.verbose ? 'debug' : (nonEmptyEnv(localOverrides.LOG_LEVEL) ?? 'info'),
    LOG_FORMAT: nonEmptyEnv(localOverrides.LOG_FORMAT) ?? 'pretty',
  };

  if (useGateway) {
    apiEnv.API_PUBLIC_URL = ORBSTACK_DOMAINS.api;
  }

  const readerOverrides = plan.env === 'sit' ? sitVars : localOverrides;
  apiEnv.MAIL_DRIVER =
    nonEmptyEnv(readerOverrides?.MAIL_DRIVER) ?? (plan.env === 'local' ? 'file' : 'disabled');
  for (const key of [
    'REDIS_URL',
    'SMTP_HOST',
    'SMTP_PORT',
    'SMTP_USER',
    'SMTP_PASSWORD',
    'MAIL_FROM',
  ]) {
    const value = nonEmptyEnv(readerOverrides?.[key]);
    if (value !== undefined) apiEnv[key] = value;
  }

  if (plan.env === 'sit' && sitVars !== null) {
    apiEnv.STORAGE_DRIVER = 'cos';
    for (const key of REQUIRED_SIT_DB_ENV_KEYS) {
      const value = nonEmptyEnv(sitVars[key]);
      if (value !== undefined) {
        apiEnv[key] = value;
      }
    }
    const cosDomain = nonEmptyEnv(sitVars.COS_DOMAIN);
    if (cosDomain !== undefined) {
      apiEnv.COS_DOMAIN = cosDomain;
    }
  } else {
    if (databaseUrl !== undefined) {
      apiEnv.DATABASE_URL = databaseUrl;
    }
    apiEnv.JWT_SECRET = nonEmptyEnv(localOverrides.JWT_SECRET) ?? DEFAULT_LOCAL_JWT_SECRET;
    apiEnv.STORAGE_DRIVER = 'local';
    apiEnv.LOCAL_STORAGE_DIR = localStorageDir;
  }

  // --api sit 经 Vite 同源 /api 代理转发，规避跨站 SameSite=Lax Refresh Cookie 丢失与远端 CORS 配置依赖。
  const adminEnv: Record<string, string> = {
    ADMIN_DEV_PORT: String(ports.admin),
    ADMIN_DEV_API_PROXY_TARGET:
      plan.apiMode === 'sit' && sitApiUrl !== undefined
        ? sitApiUrl
        : `http://127.0.0.1:${ports.api}`,
    VITE_MAIN_SITE_URL: urls.main,
  };
  if (useGateway) {
    adminEnv.ADMIN_DEV_HOST = '0.0.0.0';
    adminEnv.ADMIN_DEV_HMR_CLIENT_PORT = '443';
    adminEnv.VITE_API_BASE_URL = ORBSTACK_DOMAINS.api;
  }
  if (plan.env === 'sit' || plan.apiMode === 'sit') {
    adminEnv.VITE_DEV_ENV_BADGE = 'sit';
  }

  const mainEnv: Record<string, string> = {
    PORT: String(ports.main),
    HOST: useGateway ? '0.0.0.0' : '127.0.0.1',
    NUXT_PUBLIC_SITE_URL: urls.main,
    NUXT_PUBLIC_API_BASE_URL: urls.api,
    NUXT_API_INTERNAL_BASE_URL:
      plan.apiMode === 'sit' && sitApiUrl !== undefined
        ? sitApiUrl
        : `http://127.0.0.1:${ports.api}`,
  };
  if (useGateway) {
    mainEnv.MAIN_DEV_HMR_CLIENT_PORT = '443';
  }

  return {
    repoRoot,
    plan,
    useGateway,
    needsDockerPostgres,
    usesExternalLocalDb,
    ports,
    databaseUrl,
    localStorageDir,
    apiEnv,
    adminEnv,
    mainEnv,
    urls,
    sitSummary,
  };
};
