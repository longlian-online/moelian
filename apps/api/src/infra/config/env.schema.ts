import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { z } from 'zod';

const BOOLEAN_TRUE_VALUES = new Set(['true', '1', 'yes', 'on']);
const BOOLEAN_FALSE_VALUES = new Set(['false', '0', 'no', 'off', '']);
const NUMERIC_ONLY_PATTERN = /^\d+$/;
const TRAILING_SLASHES_PATTERN = /\/+$/;

const parseBooleanFlag = (value: string | undefined, defaultValue: boolean): boolean => {
  if (value === undefined) return defaultValue;
  const normalized = value.trim().toLowerCase();
  if (BOOLEAN_TRUE_VALUES.has(normalized)) return true;
  if (BOOLEAN_FALSE_VALUES.has(normalized)) return false;
  return defaultValue;
};

const parseTrustProxy = (
  raw: string | undefined,
): { ok: true; value: boolean | string | Array<string> } | { ok: false; message: string } => {
  const trimmed = (raw ?? 'loopback').trim();
  if (trimmed === '' || trimmed.toLowerCase() === 'false') {
    return { ok: true, value: false };
  }
  if (trimmed.toLowerCase() === 'true') {
    return { ok: true, value: true };
  }
  if (NUMERIC_ONLY_PATTERN.test(trimmed)) {
    return {
      ok: false,
      message:
        'API_TRUST_PROXY 不能使用数字跳数（@nestjs/platform-node 不支持），请使用 loopback、具体代理 IP 或 CIDR 网段',
    };
  }
  const entries = trimmed
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  if (entries.length === 0) {
    return { ok: true, value: false };
  }
  if (entries.some((item) => NUMERIC_ONLY_PATTERN.test(item))) {
    return {
      ok: false,
      message:
        'API_TRUST_PROXY 列表中不能包含纯数字跳数，请改为 loopback、具体代理 IP 或 CIDR 网段',
    };
  }
  return { ok: true, value: entries.length === 1 ? (entries[0] ?? false) : entries };
};

const parseOriginList = (
  raw: string | undefined,
  defaultOrigins: ReadonlyArray<string>,
): Array<string> => {
  if (raw === undefined) {
    return [...defaultOrigins];
  }
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
};

const RawEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    API_HOST: z.string().trim().min(1).default('127.0.0.1'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    API_TRUST_PROXY: z.string().optional(),
    DATABASE_URL: z.string().trim().min(1, '必须提供 DATABASE_URL'),
    JWT_SECRET: z.string().optional(),
    NUXT_APP_SECRET: z.string().optional(),
    AUTH_COOKIE_DOMAIN: z.string().trim().optional(),
    CORS_ALLOWED_ORIGINS: z.string().optional(),
    DOCS_ENABLED: z.string().optional(),
    CLEANUP_CRON_ENABLED: z.string().optional(),
    COS_SECRET_ID: z.string().optional(),
    COS_SECRET_KEY: z.string().optional(),
    COS_BUCKET: z.string().optional(),
    COS_REGION: z.string().optional(),
    COS_URL: z.string().optional(),
    COS_DOMAIN: z.string().optional(),
    NUXT_STORAGE_COS_SECRET_ID: z.string().optional(),
    NUXT_STORAGE_COS_SECRET_KEY: z.string().optional(),
    NUXT_STORAGE_COS_BUCKET: z.string().optional(),
    NUXT_STORAGE_COS_REGION: z.string().optional(),
    NUXT_STORAGE_COS_URL: z.string().optional(),
    NUXT_STORAGE_COS_DOMAIN: z.string().optional(),
  })
  .superRefine((env, ctx) => {
    const trustProxy = parseTrustProxy(env.API_TRUST_PROXY);
    if (!trustProxy.ok) {
      ctx.addIssue({
        code: 'custom',
        path: ['API_TRUST_PROXY'],
        message: trustProxy.message,
      });
    }

    const secret =
      env.JWT_SECRET?.trim() ??
      (env.NODE_ENV !== 'production' ? env.NUXT_APP_SECRET?.trim() : undefined);
    if (!secret || secret.length < 32) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_SECRET'],
        message: 'JWT_SECRET 长度至少 32 个字符（生产环境不可回退）',
      });
    }
  });

export interface AppConfig {
  readonly nodeEnv: 'development' | 'production' | 'test';
  readonly isProduction: boolean;
  readonly api: {
    readonly host: string;
    readonly port: number;
    readonly trustProxy: boolean | string | ReadonlyArray<string>;
  };
  readonly database: {
    readonly url: string;
  };
  readonly auth: {
    readonly jwtSecret: string;
    readonly accessTokenTtlSeconds: number;
    readonly refreshTokenTtlSeconds: number;
    readonly refreshCookieName: string;
    readonly refreshCookiePath: string;
    readonly refreshCookieDomain: string | undefined;
  };
  readonly cors: {
    readonly allowedOrigins: ReadonlyArray<string>;
  };
  readonly cos: {
    readonly secretId: string;
    readonly secretKey: string;
    readonly bucket: string;
    readonly region: string;
    readonly url: string;
    readonly domain: string;
  };
  readonly docs: {
    readonly enabled: boolean;
  };
  readonly cleanup: {
    readonly cronEnabled: boolean;
  };
}

export const parseEnv = (rawEnv: Readonly<Record<string, string | undefined>>): AppConfig => {
  const parsed = RawEnvSchema.parse(rawEnv);
  const trustProxyResult = parseTrustProxy(parsed.API_TRUST_PROXY);
  const trustProxy = trustProxyResult.ok ? trustProxyResult.value : false;
  const isProduction = parsed.NODE_ENV === 'production';

  const jwtSecret =
    parsed.JWT_SECRET?.trim() ?? (!isProduction ? (parsed.NUXT_APP_SECRET?.trim() ?? '') : '');

  const defaultOrigins = isProduction ? [] : ['http://localhost:3000', 'http://localhost:5173'];
  const allowedOrigins = parseOriginList(parsed.CORS_ALLOWED_ORIGINS, defaultOrigins);

  const cosUrl = (parsed.COS_URL ?? parsed.NUXT_STORAGE_COS_URL ?? '')
    .trim()
    .replace(TRAILING_SLASHES_PATTERN, '');

  return Object.freeze({
    nodeEnv: parsed.NODE_ENV,
    isProduction,
    api: Object.freeze({
      host: parsed.API_HOST,
      port: parsed.API_PORT,
      trustProxy,
    }),
    database: Object.freeze({
      url: parsed.DATABASE_URL,
    }),
    auth: Object.freeze({
      jwtSecret,
      accessTokenTtlSeconds: 15 * 60,
      refreshTokenTtlSeconds: 7 * 24 * 60 * 60,
      refreshCookieName: 'moelian_refresh',
      refreshCookiePath: '/auth',
      refreshCookieDomain:
        parsed.AUTH_COOKIE_DOMAIN && parsed.AUTH_COOKIE_DOMAIN.length > 0
          ? parsed.AUTH_COOKIE_DOMAIN
          : undefined,
    }),
    cors: Object.freeze({
      allowedOrigins: Object.freeze(allowedOrigins),
    }),
    cos: Object.freeze({
      secretId: (parsed.COS_SECRET_ID ?? parsed.NUXT_STORAGE_COS_SECRET_ID ?? '').trim(),
      secretKey: (parsed.COS_SECRET_KEY ?? parsed.NUXT_STORAGE_COS_SECRET_KEY ?? '').trim(),
      bucket: (parsed.COS_BUCKET ?? parsed.NUXT_STORAGE_COS_BUCKET ?? '').trim(),
      region: (parsed.COS_REGION ?? parsed.NUXT_STORAGE_COS_REGION ?? '').trim(),
      url: cosUrl,
      domain: (parsed.COS_DOMAIN ?? parsed.NUXT_STORAGE_COS_DOMAIN ?? '').trim(),
    }),
    docs: Object.freeze({
      enabled: parseBooleanFlag(parsed.DOCS_ENABLED, false),
    }),
    cleanup: Object.freeze({
      cronEnabled: parseBooleanFlag(parsed.CLEANUP_CRON_ENABLED, false),
    }),
  });
};

const findPackageRoot = (startDir: string): string | undefined => {
  let current = resolve(startDir);
  for (;;) {
    if (existsSync(join(current, 'package.json'))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) {
      return undefined;
    }
    current = parent;
  }
};

/**
 * 独立于源码目录（src/infra/config/）与 tsdown 产物目录（dist/），
 * 先定位最近的 apps/api 包根目录，再按 apps/api/.env -> 仓库根 .env 顺序构造候选路径，
 * 避免产物运行期跳过 apps/api/.env 或向上越界读取仓库外目录。
 */
export const resolveLocalEnvCandidates = (
  moduleUrl: string = import.meta.url,
): ReadonlyArray<string> => {
  const apiRoot = findPackageRoot(dirname(fileURLToPath(moduleUrl)));
  if (!apiRoot) {
    return [];
  }
  return [join(apiRoot, '.env'), resolve(apiRoot, '../..', '.env')];
};

/**
 * 按 process.env > apps/api/.env > ../../.env 顺序补充环境变量；
 * Node 原生 loadEnvFile 不会覆盖已存在的 process.env 变量。
 * 测试环境下跳过本地 .env 加载，保证测试与开发者本机环境完全隔离。
 */
export const loadLocalEnv = (moduleUrl: string = import.meta.url): void => {
  if (process.env.NODE_ENV === 'test' || process.env.MOELIAN_SKIP_DOTENV === 'true') {
    return;
  }

  for (const envPath of resolveLocalEnvCandidates(moduleUrl)) {
    try {
      process.loadEnvFile(envPath);
    } catch (error: unknown) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        continue;
      }
      throw error;
    }
  }
};
