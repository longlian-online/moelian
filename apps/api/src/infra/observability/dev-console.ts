import { createConsola, LogLevels } from 'consola';
import type { ConsolaInstance } from 'consola';
import { ZodError } from 'zod';

import { LOCAL_STORAGE_DEV_PATH_PREFIX } from '#infra/config/env.schema.ts';
import type { AppConfig } from '#infra/config/env.schema.ts';
import { ERROR_STATUS_MAP } from '@moelian/contracts/errors';

export type ConsoleLogFormat = 'json' | 'pretty';

export interface DisplayBaseUrl {
  url: string;
  bindHint?: string;
}

export interface DevLogEmitOptions {
  suppressStartupBox?: boolean;
}

const SHORT_ID_LENGTH = 8;

const QUIET_NEST_CONTEXTS = new Set([
  'NestFactory',
  'InstanceLoader',
  'RoutesResolver',
  'RouterExplorer',
  'NestApplication',
  'LocksModule',
]);

const QUIET_HEALTH_ROUTES = new Set(['/healthz', '/readyz']);

const VERBOSE_LOG_LEVELS = new Set(['debug', 'verbose', 'silly']);
const WILDCARD_HOSTS = new Set(['', '0.0.0.0', '::']);
const RESERVED_META_KEYS = new Set([
  'timestamp',
  'level',
  'message',
  'context',
  'event',
  'error',
  'stack',
  'request_id',
  'trace_id',
  'span_id',
]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const resolveConsoleFormat = (
  configured: AppConfig['log']['format'],
  nodeEnv: AppConfig['nodeEnv'],
  isTTY: boolean | undefined,
): ConsoleLogFormat => {
  if (configured === 'json' || configured === 'pretty') {
    return configured;
  }
  return nodeEnv === 'development' && Boolean(isTTY) ? 'pretty' : 'json';
};

export const shouldSuppressNestStartupLog = (
  level: string,
  context: unknown,
  configuredLevel: string,
): boolean =>
  level === 'info' &&
  typeof context === 'string' &&
  QUIET_NEST_CONTEXTS.has(context) &&
  !VERBOSE_LOG_LEVELS.has(configuredLevel);

export const shouldSuppressDevHttpLog = (
  info: Record<string, unknown>,
  configuredLevel: string,
): boolean => {
  if (VERBOSE_LOG_LEVELS.has(configuredLevel)) return false;
  const statusCode = typeof info.status_code === 'number' ? info.status_code : 0;
  if (statusCode >= ERROR_STATUS_MAP.BAD_REQUEST) return false;

  const method = typeof info.method === 'string' ? info.method.toUpperCase() : '';
  if (method === 'OPTIONS') return true;

  const route = typeof info.route === 'string' ? info.route : '';
  return QUIET_HEALTH_ROUTES.has(route) || route.startsWith(LOCAL_STORAGE_DEV_PATH_PREFIX);
};

export const formatDisplayBaseUrl = (host: string, port: number): DisplayBaseUrl => {
  const trimmed = host.trim();
  if (WILDCARD_HOSTS.has(trimmed)) {
    return {
      url: `http://localhost:${port}`,
      bindHint: `${trimmed || '0.0.0.0'}:${port}`,
    };
  }
  const formattedHost =
    trimmed.includes(':') && !trimmed.startsWith('[') ? `[${trimmed}]` : trimmed;
  return { url: `http://${formattedHost}:${port}` };
};

export const createDevConsole = (): ConsolaInstance => createConsola({ level: LogLevels.trace });

const buildStartupBox = (info: Record<string, unknown>): Parameters<ConsolaInstance['box']>[0] => {
  const startupMs = typeof info.startup_ms === 'number' ? info.startup_ms : undefined;
  const url = typeof info.url === 'string' ? info.url : 'http://127.0.0.1:3001';
  const publicUrl =
    typeof info.public_url === 'string' && info.public_url.length > 0 ? info.public_url : undefined;
  const storageDriver = typeof info.storage_driver === 'string' ? info.storage_driver : undefined;
  const bindHint = typeof info.bind_hint === 'string' ? ` (${info.bind_hint})` : '';
  const otelSignals = Array.isArray(info.otel_signals)
    ? info.otel_signals.filter((item): item is string => typeof item === 'string')
    : [];

  const lines = [
    ...(publicUrl ? [`Public:   ${publicUrl}`] : []),
    `Local:    ${url}${bindHint}`,
    ...(info.docs_enabled === true && typeof info.docs_url === 'string'
      ? [
          `Docs:     ${info.docs_url}`,
          ...(typeof info.openapi_url === 'string' ? [`OpenAPI:  ${info.openapi_url}`] : []),
        ]
      : ['Docs:     disabled (pass --docs to enable)']),
    ...(typeof info.health_url === 'string' ? [`Health:   ${info.health_url}`] : []),
    ...(storageDriver ? [`Storage:  ${storageDriver}`] : []),
    `Mode:     ${typeof info.node_env === 'string' ? info.node_env : 'development'} · OTel ${otelSignals.length > 0 ? otelSignals.join('+') : 'off'} · Cron ${info.cron_enabled === true ? 'on' : 'off'}`,
  ];

  return {
    title: startupMs !== undefined ? `Moelian API  ready in ${startupMs} ms` : 'Moelian API',
    message: lines.join('\n'),
    style: { padding: 1, borderColor: 'cyan', borderStyle: 'rounded' },
  };
};

const buildCompactStartupLine = (info: Record<string, unknown>): string => {
  const startupMs = typeof info.startup_ms === 'number' ? `in ${info.startup_ms}ms` : '';
  const publicUrl =
    typeof info.public_url === 'string' && info.public_url.length > 0 ? info.public_url : undefined;
  const url = publicUrl ?? (typeof info.url === 'string' ? info.url : 'http://127.0.0.1:3001');
  const storage = typeof info.storage_driver === 'string' ? `storage=${info.storage_driver}` : '';
  return ['Moelian API ready', startupMs, '·', url, storage]
    .filter((part) => part.length > 0)
    .join(' ');
};

const toSanitizedError = (info: Record<string, unknown>): Error | undefined => {
  const source = isRecord(info.error) ? info.error : info;
  const stack = typeof source.stack === 'string' ? source.stack : undefined;
  const message =
    source === info.error && typeof source.message === 'string' ? source.message : undefined;
  if (!stack && !message) return undefined;

  const error = new Error(message ?? '');
  if (typeof source.name === 'string') error.name = source.name;
  if (stack) error.stack = stack;
  return error;
};

export const emitDevLog = (
  devConsole: ConsolaInstance,
  info: Record<string, unknown>,
  configuredLevel: string,
  options: DevLogEmitOptions = {},
): void => {
  const level = typeof info.level === 'string' ? info.level : 'info';
  if (shouldSuppressNestStartupLog(level, info.context, configuredLevel)) return;

  if (info.event === 'api.started') {
    if (options.suppressStartupBox) {
      devConsole.info(buildCompactStartupLine(info));
      return;
    }
    devConsole.box(buildStartupBox(info));
    return;
  }

  if (info.event === 'http.request.completed') {
    if (shouldSuppressDevHttpLog(info, configuredLevel)) return;
    const statusCode = typeof info.status_code === 'number' ? info.status_code : 0;
    const duration = typeof info.duration_ms === 'number' ? `${info.duration_ms.toFixed(1)}ms` : '';
    const summary = [
      typeof info.method === 'string' ? info.method : 'HTTP',
      typeof info.route === 'string' ? info.route : 'unmatched',
      String(statusCode),
      duration,
      typeof info.error_code === 'string' ? info.error_code : '',
      typeof info.request_id === 'string' ? `req=${info.request_id.slice(0, SHORT_ID_LENGTH)}` : '',
      typeof info.trace_id === 'string' ? `trace=${info.trace_id.slice(0, SHORT_ID_LENGTH)}` : '',
    ]
      .filter((part) => part.length > 0)
      .join(' ');

    if (statusCode >= ERROR_STATUS_MAP.INTERNAL_SERVER_ERROR) {
      devConsole.error(summary);
    } else if (statusCode >= ERROR_STATUS_MAP.BAD_REQUEST) {
      devConsole.warn(summary);
    } else {
      devConsole.info(summary);
    }
    return;
  }

  if (info.event === 'mail.local.sent') {
    const to = typeof info.to === 'string' ? info.to : '';
    const text =
      typeof info.text === 'string' && info.text.length > 0
        ? info.text
        : typeof info.subject === 'string'
          ? info.subject
          : '';
    const summary = [to, text].filter((part) => part.length > 0).join(' · ');
    devConsole.withTag('mail').info(summary);
    return;
  }

  const target =
    typeof info.context === 'string' && info.context.length > 0
      ? devConsole.withTag(info.context)
      : devConsole;
  const extra = Object.fromEntries(
    Object.entries(info).filter(([key, val]) => !RESERVED_META_KEYS.has(key) && val !== undefined),
  );
  if (typeof info.request_id === 'string') extra.req = info.request_id.slice(0, SHORT_ID_LENGTH);
  if (typeof info.trace_id === 'string') extra.trace = info.trace_id.slice(0, SHORT_ID_LENGTH);

  const args: Array<unknown> = [];
  if (Object.keys(extra).length > 0) args.push(extra);
  const sanitizedError = toSanitizedError(info);
  if (sanitizedError) args.push(sanitizedError);

  const message = info.message ?? '';
  if (level === 'error') {
    target.error(message, ...args);
  } else if (level === 'warn') {
    target.warn(message, ...args);
  } else if (level === 'debug') {
    target.debug(message, ...args);
  } else if (level === 'verbose' || level === 'silly') {
    target.verbose(message, ...args);
  } else {
    target.info(message, ...args);
  }
};

export const logStartupError = (
  error: unknown,
  devConsole: ConsolaInstance = createDevConsole(),
): void => {
  if (error instanceof ZodError) {
    const details = error.issues
      .map((issue) => `· ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    devConsole.error(`Moelian API 启动失败：环境变量配置校验未通过\n${details}`);
    return;
  }

  const code =
    error instanceof Error && 'code' in error && typeof error.code === 'string'
      ? error.code
      : undefined;
  if (code?.startsWith('ERR_PARSE_ARGS_')) {
    devConsole.error(
      `Moelian API 启动失败：无效命令行参数（${error instanceof Error ? error.message : String(error)}）\n提示：运行 pnpm -F @moelian/api dev -- --help 查看可用选项`,
    );
    return;
  }
  if (code === 'EADDRINUSE') {
    devConsole.error(
      `Moelian API 启动失败：监听端口已被占用（${error instanceof Error ? error.message : String(error)}）\n提示：请释放占用进程，或通过 --port / API_PORT 更换监听端口`,
    );
    return;
  }
  devConsole.error('Moelian API 启动失败', error);
};
