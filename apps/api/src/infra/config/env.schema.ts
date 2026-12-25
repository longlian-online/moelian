import { resolve } from 'node:path';

import { z } from 'zod';

import {
  DEFAULT_CDN_AUTH_TTL_SECONDS,
  DEFAULT_CDN_URL_REUSE_PERCENT,
  validateCdnSignerConfig,
} from './cdn-config.ts';
import { resolveRepoRoot } from './env-loader.ts';

const BOOLEAN_TRUE_VALUES = new Set(['true', '1', 'yes', 'on']);
const BOOLEAN_FALSE_VALUES = new Set(['false', '0', 'no', 'off', '']);
const NUMERIC_ONLY_PATTERN = /^\d+$/;
const TRAILING_SLASHES_PATTERN = /\/+$/;

const MIN_JWT_SECRET_LENGTH = 32;
const DEFAULT_DEV_MAIN_ORIGINS = ['http://localhost:3000'] as const;
const DEFAULT_DEV_ADMIN_ORIGINS = ['http://localhost:5173'] as const;
const LOG_LEVELS = ['error', 'warn', 'info', 'http', 'verbose', 'debug', 'silly'] as const;
const LOG_FORMATS = ['auto', 'json', 'pretty'] as const;
const STORAGE_DRIVERS = ['cos', 'local'] as const;
const MAIL_DRIVERS = ['disabled', 'file', 'smtp'] as const;
const AUTO_BOOLEAN_MODES = ['auto', 'true', 'false'] as const;
const DEFAULT_SMTP_TLS_PORT = 465;
const SMTP_SUBMISSION_PORT = 587;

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
const MailDriverSchema = enumEnvSchema('MAIL_DRIVER', MAIL_DRIVERS, 'disabled');
const AuthCookieSecureSchema = enumEnvSchema('AUTH_COOKIE_SECURE', AUTO_BOOLEAN_MODES, 'auto');
const SmtpSecureSchema = enumEnvSchema('SMTP_SECURE', AUTO_BOOLEAN_MODES, 'auto');

const optionalPortEnvSchema = (defaultPort: number) =>
  z.preprocess(
    (raw) => (typeof raw === 'string' && raw.trim().length === 0 ? undefined : raw),
    z.coerce.number().int().min(1).max(65535).default(defaultPort),
  );

const optionalIntEnvSchema = (defaultValue: number) =>
  z.preprocess(
    (raw) => (typeof raw === 'string' && raw.trim().length === 0 ? undefined : raw),
    z.coerce.number().int().default(defaultValue),
  );

const resolveLocalDirPath = (rawDir: string | undefined, defaultSubdir: string): string => {
  const baseDir = resolveRepoRoot() ?? process.cwd();
  return rawDir && rawDir.length > 0
    ? resolve(baseDir, rawDir)
    : resolve(baseDir, '.local', defaultSubdir);
};

const parseOriginList = (
  raw: string | undefined,
  defaultOrigins: ReadonlyArray<string>,
): ReadonlyArray<string> => {
  if (raw === undefined) {
    return Object.freeze([...defaultOrigins]);
  }
  return Object.freeze([
    ...new Set(
      raw
        .split(',')
        .map((item) => item.trim().replace(TRAILING_SLASHES_PATTERN, ''))
        .filter((item) => item.length > 0),
    ),
  ]);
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
    MAIN_ALLOWED_ORIGINS: z.string().optional(),
    ADMIN_ALLOWED_ORIGINS: z.string().optional(),
    CORS_ALLOWED_ORIGINS: z.string().optional(),
    LOG_LEVEL: LogLevelSchema,
    LOG_FORMAT: LogFormatSchema,
    DOCS_ENABLED: optionalBooleanFlagSchema(),
    CRON_ENABLED: optionalBooleanFlagSchema(),
    STORAGE_DRIVER: StorageDriverSchema,
    LOCAL_STORAGE_DIR: z.string().trim().optional(),
    LOCAL_STORAGE_PUBLIC_BASE_URL: z.string().trim().optional(),
    MAIL_DRIVER: MailDriverSchema,
    MAIL_FILE_DIR: z.string().trim().optional(),
    MAIL_FROM: z.string().trim().optional(),
    SMTP_HOST: z.string().trim().optional(),
    SMTP_PORT: optionalPortEnvSchema(DEFAULT_SMTP_TLS_PORT),
    SMTP_SECURE: SmtpSecureSchema,
    SMTP_USER: z.string().trim().optional(),
    SMTP_PASSWORD: z.string().trim().optional(),
    COS_SECRET_ID: z.string().optional(),
    COS_SECRET_KEY: z.string().optional(),
    COS_BUCKET: z.string().optional(),
    COS_REGION: z.string().optional(),
    COS_URL: z.string().optional(),
    COS_DOMAIN: z.string().optional(),
    CDN_ENABLED: optionalBooleanFlagSchema(),
    CDN_URL_PREFIX: z.string().trim().optional(),
    CDN_AUTH_KEY: z.string().trim().optional(),
    CDN_AUTH_TTL_SECONDS: optionalIntEnvSchema(DEFAULT_CDN_AUTH_TTL_SECONDS),
    CDN_URL_REUSE_PERCENT: optionalIntEnvSchema(DEFAULT_CDN_URL_REUSE_PERCENT),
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

    if (isProduction && env.MAIL_DRIVER === 'file') {
      ctx.addIssue({
        code: 'custom',
        path: ['MAIL_DRIVER'],
        message: '生产环境禁止启用 MAIL_DRIVER=file，请配置 SMTP 邮件服务或设置为 disabled',
      });
      return z.NEVER;
    }

    const mailFrom = env.MAIL_FROM && env.MAIL_FROM.length > 0 ? env.MAIL_FROM : undefined;
    const smtpHost = env.SMTP_HOST && env.SMTP_HOST.length > 0 ? env.SMTP_HOST : undefined;
    const smtpUser = env.SMTP_USER && env.SMTP_USER.length > 0 ? env.SMTP_USER : undefined;
    const smtpPassword =
      env.SMTP_PASSWORD && env.SMTP_PASSWORD.length > 0 ? env.SMTP_PASSWORD : undefined;
    const smtpSecure =
      env.SMTP_SECURE === 'auto'
        ? env.SMTP_PORT === DEFAULT_SMTP_TLS_PORT
        : env.SMTP_SECURE === 'true';
    const smtpRequireTls = !smtpSecure && (isProduction || env.SMTP_PORT === SMTP_SUBMISSION_PORT);

    if (env.MAIL_DRIVER === 'smtp') {
      const missingFields: Array<string> = [];
      if (!smtpHost) missingFields.push('SMTP_HOST');
      if (!smtpUser) missingFields.push('SMTP_USER');
      if (!smtpPassword) missingFields.push('SMTP_PASSWORD');
      if (!mailFrom) missingFields.push('MAIL_FROM');
      if (missingFields.length > 0) {
        ctx.addIssue({
          code: 'custom',
          path: [missingFields[0] ?? 'MAIL_DRIVER'],
          message: `启用 MAIL_DRIVER=smtp 必须配置 ${missingFields.join('、')}`,
        });
        return z.NEVER;
      }
    }

    if (isProduction && env.AUTH_COOKIE_SECURE === 'false') {
      ctx.addIssue({
        code: 'custom',
        path: ['AUTH_COOKIE_SECURE'],
        message: '生产环境禁止设置 AUTH_COOKIE_SECURE=false，Refresh Cookie 必须启用 Secure',
      });
      return z.NEVER;
    }

    const cdnEnabled = env.CDN_ENABLED ?? false;
    const rawCdnUrlPrefix = env.CDN_URL_PREFIX ?? '';
    let cdnUrlPrefix = rawCdnUrlPrefix.replace(TRAILING_SLASHES_PATTERN, '');
    let cdnAuthKey = env.CDN_AUTH_KEY ?? '';
    const cdnAuthTtlSeconds = env.CDN_AUTH_TTL_SECONDS;
    const cdnUrlReusePercent = env.CDN_URL_REUSE_PERCENT;

    if (cdnEnabled && env.STORAGE_DRIVER === 'cos') {
      const validation = validateCdnSignerConfig({
        urlPrefix: rawCdnUrlPrefix,
        authKey: cdnAuthKey,
        authTtlSeconds: cdnAuthTtlSeconds,
        urlReusePercent: cdnUrlReusePercent,
      });
      if (!validation.ok) {
        ctx.addIssue({
          code: 'custom',
          path: [validation.field],
          message: validation.message,
        });
        return z.NEVER;
      }
      cdnUrlPrefix = validation.value.urlPrefix;
      cdnAuthKey = validation.value.authKey;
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

    // 过渡期仅当新变量未显式配置时回退旧 CORS_ALLOWED_ORIGINS，防止既有 ConfigMap 升级瞬间断流。
    const usedLegacyCorsFallback =
      env.CORS_ALLOWED_ORIGINS !== undefined &&
      (env.MAIN_ALLOWED_ORIGINS === undefined || env.ADMIN_ALLOWED_ORIGINS === undefined);
    const mainAllowedOrigins = parseOriginList(
      env.MAIN_ALLOWED_ORIGINS ?? env.CORS_ALLOWED_ORIGINS,
      isProduction ? [] : DEFAULT_DEV_MAIN_ORIGINS,
    );
    const adminAllowedOrigins = parseOriginList(
      env.ADMIN_ALLOWED_ORIGINS ?? env.CORS_ALLOWED_ORIGINS,
      isProduction ? [] : DEFAULT_DEV_ADMIN_ORIGINS,
    );
    const publicUrl =
      env.API_PUBLIC_URL && env.API_PUBLIC_URL.length > 0
        ? env.API_PUBLIC_URL.replace(TRAILING_SLASHES_PATTERN, '')
        : undefined;
    const localDir = resolveLocalDirPath(env.LOCAL_STORAGE_DIR, 'storage');
    const mailDir = resolveLocalDirPath(env.MAIL_FILE_DIR, 'mail');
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
        mainAllowedOrigins,
        adminAllowedOrigins,
        usedLegacyCorsFallback,
      }),
      storage: Object.freeze({
        driver: env.STORAGE_DRIVER,
        localDir,
        localPublicBaseUrl,
      }),
      mail: Object.freeze({
        driver: env.MAIL_DRIVER,
        directory: mailDir,
        from: mailFrom ?? '',
        host: smtpHost ?? '',
        port: env.SMTP_PORT,
        secure: smtpSecure,
        requireTls: smtpRequireTls,
        user: smtpUser ?? '',
        password: smtpPassword ?? '',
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
      cdn: Object.freeze({
        enabled: cdnEnabled,
        urlPrefix: cdnUrlPrefix,
        authKey: cdnAuthKey,
        authTtlSeconds: cdnAuthTtlSeconds,
        urlReusePercent: cdnUrlReusePercent,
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
