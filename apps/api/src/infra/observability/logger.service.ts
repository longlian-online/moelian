import { Injectable, LoggerService } from '@nestjs/common';
import { context, isSpanContextValid, trace } from '@opentelemetry/api';
import { OpenTelemetryTransportV3 } from '@opentelemetry/winston-transport';
import { createLogger, format, Logger, transports } from 'winston';

import { AppConfigService } from '#infra/config/app-config.service.ts';

import { createDevConsole, emitDevLog, resolveConsoleFormat } from './dev-console.ts';
import { sanitizeLogValue } from './log-sanitizer.ts';
import { getRequestLogFields } from './request-context.ts';

const enrich = format((info) => {
  Object.assign(info, getRequestLogFields());
  const spanContext = trace.getSpanContext(context.active());
  if (spanContext && isSpanContextValid(spanContext)) {
    info.trace_id = spanContext.traceId;
    info.span_id = spanContext.spanId;
  }
  // 对可序列化字段脱敏，同时保留 Winston 内部使用的 Symbol 键。
  const sanitized = sanitizeLogValue(info);
  if (sanitized && typeof sanitized === 'object') {
    Object.assign(info, sanitized);
  }
  return info;
});

const createWinstonLogger = (config: AppConfigService): Logger => {
  const consoleFormat = resolveConsoleFormat(
    config.log.format,
    config.nodeEnv,
    process.stdout.isTTY,
  );
  const devConsole = consoleFormat === 'pretty' ? createDevConsole() : undefined;
  const suppressStartupBox = process.env.MOELIAN_DEV_ORCHESTRATED === 'true';

  const consoleTransportFormat = devConsole
    ? format((info) => {
        emitDevLog(devConsole, info, config.log.level, { suppressStartupBox });
        return false;
      })()
    : format.json();

  return createLogger({
    level: config.log.level,
    format: format.combine(format.errors({ stack: true }), enrich(), format.timestamp()),
    transports: [
      new transports.Console({ format: consoleTransportFormat }),
      new OpenTelemetryTransportV3(),
    ],
  });
};

const formatNestMessage = (message: unknown): string =>
  typeof message === 'string' ? message : JSON.stringify(sanitizeLogValue(message));

const extractMeta = (optionalParams: Array<unknown>): Record<string, unknown> => {
  if (optionalParams.length === 0) return {};
  if (optionalParams.length === 1) {
    const first = optionalParams[0];
    if (typeof first === 'string') return { context: first };
    if (first instanceof Error) return { error: first };
    if (first && typeof first === 'object' && !Array.isArray(first)) {
      return Object.fromEntries(Object.entries(first));
    }
  }
  const last = optionalParams.at(-1);
  if (typeof last === 'string') {
    return { context: last, details: optionalParams.slice(0, -1) };
  }
  return { details: optionalParams };
};

@Injectable()
export class AppLoggerService implements LoggerService {
  private readonly logger: Logger;

  constructor(config: AppConfigService) {
    this.logger = createWinstonLogger(config);
  }

  info(message: string, meta?: Record<string, unknown>): void {
    this.logger.info(message, meta ?? {});
  }

  warn(message: unknown, ...optionalParams: Array<unknown>): void {
    this.logger.warn(formatNestMessage(message), extractMeta(optionalParams));
  }

  error(message: unknown, ...optionalParams: Array<unknown>): void {
    this.logger.error(formatNestMessage(message), extractMeta(optionalParams));
  }

  debug(message: unknown, ...optionalParams: Array<unknown>): void {
    this.logger.debug(formatNestMessage(message), extractMeta(optionalParams));
  }

  verbose(message: unknown, ...optionalParams: Array<unknown>): void {
    this.logger.verbose(formatNestMessage(message), extractMeta(optionalParams));
  }

  log(message: unknown, ...optionalParams: Array<unknown>): void {
    this.logger.info(formatNestMessage(message), extractMeta(optionalParams));
  }
}
