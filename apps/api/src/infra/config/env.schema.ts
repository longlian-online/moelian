import { resolve } from 'node:path';

import { z } from 'zod';

import { resolveRepoRoot } from './env-loader.ts';

const BOOLEAN_TRUE_VALUES = new Set(['true', '1', 'yes', 'on']);
const BOOLEAN_FALSE_VALUES = new Set(['false', '0', 'no', 'off', '']);
const NUMERIC_ONLY_PATTERN = /^\d+$/;
const TRAILING_SLASHES_PATTERN = /\/+$/;

const MIN_JWT_SECRET_LENGTH = 32;
const DEFAULT_DEV_CORS_ORIGINS = ['http://localhost:3000', 'http://localhost:5173'] as const;
const LOG_LEVELS = ['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly'] as const;
const LOG_FORMATS = ['auto', 'json', 'pretty'] as const;
const STORAGE_DRIVERS = ['cos', 'local'] as const;
const AUTH_COOKIE_SECURE_MODES = ['auto', 'true', 'false'] as const;

export const LOCAL_STORAGE_DEV_ROUTE = '__dev/storage';
export const LOCAL_STORAGE_DEV_PATH_PREFIX = `/${LOCAL_STORAGE_DEV_ROUTE}/`;

const optionalBooleanFlagSchema = () =>
  z
    .string()
    .optional()
    .transform((raw, ctx): boolean | undefined => {
      if (raw === undefined) {
        return undefined;
      }
      const normalized = raw.trim().toLowerCase();
      if (BOOLEAN_TRUE_VALUES.has(normalized)) {
        return true;
      }
      if (BOOLEAN_FALSE_VALUES.has(normalized)) {
        return false;
      }
      ctx.addIssue({
        code: 'custom',
        message: `布尔环境变量值无效（收到 "${raw}"），请使用 true/false/1/0/yes/no/on/off`,
      });
      return z.NEVER;
    });

const TrustProxySchema = z
  .string()
  .optional()
  .transform((raw, ctx): boolean | string | ReadonlyArray<string> => {
    const trimmed = (raw ?? 'loopback').trim();
    if (trimmed === '' || trimmed.toLowerCase() === 'false') {
      return false;
    }
    if (trimmed.toLowerCase() === 'true') {
      return true;
    }
    if (NUMERIC_ONLY_PATTERN.test(trimmed)) {
      ctx.addIssue({
        code: 'custom',
        message:
          'API_TRUST_PROXY 不能使用数字跳数（@nestjs/platform-node 不支持），请使用 loopback、具体代理 IP 或 CIDR 网段',
      });
      return z.NEVER;
    }
    const entries = trimmed
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
    if (entries.length === 0) {
      return false;
    }
    if (entries.some((item) => NUMERIC_ONLY_PATTERN.test(item))) {
      ctx.addIssue({
        code: 'custom',
        message:
          'API_TRUST_PROXY 列表中不能包含纯数字跳数，请改为 loopback、具体代理 IP 或 CIDR 网段',
      });
      return z.NEVER;
    }
    return entries.length === 1 ? (entries[0] ?? false) : Object.freeze(entries);
  });

const enumEnvSchema = <const T extends readonly [string, ...Array<string>]>(
  envName: string,
  values: T,
  defaultValue: T[number],
) =>
  z
    .string()
    .optional()
    .transform((raw) => {
      const trimmed = raw?.trim().toLowerCase();
      return trimmed && trimmed.length > 0 ? trimmed : defaultValue;
    })
    .pipe(z.enum(values, `${envName} 必须为 ${values.join('/')} 之一`));

const LogLevelSchema = enumEnvSchema('LOG_LEVEL', LOG_LEVELS, 'info');
const LogFormatSchema = enumEnvSchema('LOG_FORMAT', LOG_FORMATS, 'auto');
const StorageDriverSchema = enumEnvSchema('STORAGE_DRIVER', STORAGE_DRIVERS, 'cos');
const AuthCookieSecureSchema = enumEnvSchema(
  'AUTH_COOKIE_SECURE',
  AUTH_COOKIE_SECURE_MODES,
  'auto',
);

const resolveLocalStorageDirPath = (rawDir: string | undefined): string => {
  const baseDir = resolveRepoRoot() ?? process.cwd();
  return rawDir && rawDir.length > 0
    ? resolve(baseDir, rawDir)
    : resolve(baseDir, '.local', 'storage');
};

const parseOriginList = (
  raw: string | undefined,
  defaultOrigins: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  if (raw === undefined) {
    return Object.freeze([...defaultOrigins]);
  }
  return Object.freeze(
    raw
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  );
};

const readWithFallback = (primary: string | undefined, fallback: string | undefined): string =>
  (primary ?? fallback ?? '').trim();

const AppConfigSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    API_HOST: z.string().trim().min(1).default('127.0.0.1'),
    API_PORT: z.coerce.number().int().min(1).max(65535).default(3001),
    API_PUBLIC_URL: z.string().trim().optional(),
    API_TRUST_PROXY: TrustProxySchema,
    DATABASE_URL: z.string().trim().min(1, '必须提供 DATABASE_URL'),
    REDIS_URL: z.string().trim().optional(),
    REDIS_KEY_PREFIX: z.string().trim().optional(),
    JWT_SECRET: z.string().optional(),
    NUXT_APP_SECRET: z.string().optional(),
    AUTH_COOKIE_DOMAIN: z.string().trim().optional(),
    AUTH_COOKIE_SECURE: AuthCookieSecureSchema,
    CORS_ALLOWED_ORIGINS: z.string().optional(),
    MAIL_DRIVER: z.enum(['disabled', 'file', 'smtp']).default('disabled'),
    SMTP_HOST: z.string().trim().optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_USER: z.string().optional(),
    SMTP_PASSWORD: z.string().optional(),
    MAIL_FROM: z.string().trim().optional(),
    LOG_LEVEL: LogLevelSchema,
    LOG_FORMAT: LogFormatSchema,
    DOCS_ENABLED: optionalBooleanFlagSchema(),
    CRON_ENABLED: optionalBooleanFlagSchema(),
    STORAGE_DRIVER: StorageDriverSchema,
    LOCAL_STORAGE_DIR: z.string().trim().optional(),
    LOCAL_STORAGE_PUBLIC_BASE_URL: z.string().trim().optional(),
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
  .transform((env, ctx) => {
    const isProduction = env.NODE_ENV === 'production';
    const jwtSecret =
      env.JWT_SECRET?.trim() ?? (!isProduction ? env.NUXT_APP_SECRET?.trim() : undefined);
    if (!jwtSecret || jwtSecret.length < MIN_JWT_SECRET_LENGTH) {
      ctx.addIssue({
        code: 'custom',
        path: ['JWT_SECRET'],
        message: `JWT_SECRET 长度至少 ${MIN_JWT_SECRET_LENGTH} 个字符（生产环境不可回退）`,
      });
      return z.NEVER;
    }

    if (isProduction && env.STORAGE_DRIVER === 'local') {
      ctx.addIssue({
        code: 'custom',
        path: ['STORAGE_DRIVER'],
        message: '生产环境禁止启用 STORAGE_DRIVER=local，请配置对象存储驱动（cos）',
      });
      return z.NEVER;
    }

    if (isProduction && env.AUTH_COOKIE_SECURE === 'false') {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_COOKIE_SECURE'],
        message: '生产环境禁止设置 AUTH_COOKIE_SECURE=false，Refresh Cookie 必须启用 Secure',
      });
      return z.NEVER;
    }

    const cronEnabled = env.CRON_ENABLED ?? false;
    const redisUrl = env.REDIS_URL && env.REDIS_URL.length > 0 ? env.REDIS_URL : undefined;
    if (isProduction && !redisUrl) {
      ctx.addIssue({
        code: 'custom',
        path: ['REDIS_URL'],
        message: '生产环境必须提供 REDIS_URL 以启用 Redis 客户端与分布式锁',
      });
      return z.NEVER;
    }
    const redisKeyPrefix =
      env.REDIS_KEY_PREFIX && env.REDIS_KEY_PREFIX.length > 0 ? env.REDIS_KEY_PREFIX : 'moelian';

    const defaultOrigins = isProduction ? [] : DEFAULT_DEV_CORS_ORIGINS;
    if (env.MAIL_DRIVER === 'file' && isProduction) {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_DRIVER'],
        message: '生产环境禁止使用文件邮箱，请配置 SMTP',
      });
      return z.NEVER;
    }
    if (
      env.MAIL_DRIVER === 'smtp' &&
      (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASSWORD || !env.MAIL_FROM)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_DRIVER'],
        message: 'SMTP 需要配置 SMTP_HOST、SMTP_USER、SMTP_PASSWORD 和 MAIL_FROM',
      });
      return z.NEVER;
    }
    const allowedOrigins = parseOriginList(env.CORS_ALLOWED_ORIGINS, defaultOrigins);
    const publicUrl =
      env.API_PUBLIC_URL && env.API_PUBLIC_URL.length > 0
        ? env.API_PUBLIC_URL.replace(TRAILING_SLASHES_PATTERN, '')
        : undefined;
    const localDir = resolveLocalStorageDirPath(env.LOCAL_STORAGE_DIR);
    const localPublicBaseUrl = (
      env.LOCAL_STORAGE_PUBLIC_BASE_URL && env.LOCAL_STORAGE_PUBLIC_BASE_URL.length > 0
        ? env.LOCAL_STORAGE_PUBLIC_BASE_URL
        : (publicUrl ?? `http://localhost:${env.API_PORT}`)
    ).replace(TRAILING_SLASHES_PATTERN, '');

    return Object.freeze({
      nodeEnv: env.NODE_ENV,
      isProduction,
      api: Object.freeze({
        host: env.API_HOST,
        port: env.API_PORT,
        publicUrl,
        trustProxy: env.API_TRUST_PROXY,
      }),
      database: Object.freeze({
        url: env.DATABASE_URL,
      }),
      redis: Object.freeze({
        url: redisUrl,
        keyPrefix: redisKeyPrefix,
      }),
      auth: Object.freeze({
        jwtSecret,
        refreshCookieDomain:
          env.AUTH_COOKIE_DOMAIN && env.AUTH_COOKIE_DOMAIN.length > 0
            ? env.AUTH_COOKIE_DOMAIN
            : undefined,
        refreshCookieSecure: isProduction ? 'true' : env.AUTH_COOKIE_SECURE,
      }),
      cors: Object.freeze({
        allowedOrigins,
      }),
      mail: Object.freeze({
        driver: env.MAIL_DRIVER,
        directory: resolve(resolveRepoRoot() ?? process.cwd(), '.local', 'mail'),
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        user: env.SMTP_USER,
        password: env.SMTP_PASSWORD,
        from: env.MAIL_FROM,
      }),
      storage: Object.freeze({
        driver: env.STORAGE_DRIVER,
        localDir,
        localPublicBaseUrl,
      }),
      cos: Object.freeze({
        secretId: readWithFallback(env.COS_SECRET_ID, env.NUXT_STORAGE_COS_SECRET_ID),
        secretKey: readWithFallback(env.COS_SECRET_KEY, env.NUXT_STORAGE_COS_SECRET_KEY),
        bucket: readWithFallback(env.COS_BUCKET, env.NUXT_STORAGE_COS_BUCKET),
        region: readWithFallback(env.COS_REGION, env.NUXT_STORAGE_COS_REGION),
        url: readWithFallback(env.COS_URL, env.NUXT_STORAGE_COS_URL).replace(
          TRAILING_SLASHES_PATTERN,
          '',
        ),
        domain: readWithFallback(env.COS_DOMAIN, env.NUXT_STORAGE_COS_DOMAIN),
      }),
      log: Object.freeze({
        level: env.LOG_LEVEL,
        format: env.LOG_FORMAT,
      }),
      docs: Object.freeze({
        enabled: env.DOCS_ENABLED ?? env.NODE_ENV === 'development',
      }),
      cron: Object.freeze({
        enabled: cronEnabled,
      }),
    });
  });

export type AppConfig = z.output<typeof AppConfigSchema>;

export const parseEnv = (rawEnv: Record<string, string | undefined>): AppConfig =>
  AppConfigSchema.parse(rawEnv);
