import type { IncomingMessage, ServerResponse } from 'node:http';

import { HttpException, Injectable } from '@nestjs/common';
import type { ORPCHttpException } from '@orpc/nest';
import { ORPCError } from '@orpc/server';
import type { ORPCErrorJSON } from '@orpc/server';

import { AppLoggerService } from '#infra/observability/logger.service.ts';
import { getRequestContext } from '#infra/observability/request-context.ts';
import {
  ERROR_STATUS_MAP,
  INTERNAL_SERVER_ERROR_CODE,
  INTERNAL_SERVER_ERROR_MESSAGE,
  resolveErrorStatus,
  resolveStandardErrorMessage,
  STANDARD_STATUS_TO_ERROR_CODE,
} from '@moelian/contracts/errors';
import type { AppErrorCode, CommonErrorCode } from '@moelian/contracts/errors';

import { AppError } from './app-error.ts';

export interface ResolvedHttpError {
  readonly status: number;
  readonly body: Readonly<ORPCErrorJSON<string, unknown>>;
}

const BAD_REQUEST_CODE: CommonErrorCode = 'BAD_REQUEST';
const SERVER_ERROR_THRESHOLD = ERROR_STATUS_MAP.INTERNAL_SERVER_ERROR;

const buildErrorBody = (
  defined: boolean,
  code: string,
  message: string,
  data?: unknown,
): Readonly<ORPCErrorJSON<string, unknown>> => ({
  defined,
  code,
  message,
  data,
});

const createInternalHttpError = (status: number = SERVER_ERROR_THRESHOLD): ResolvedHttpError => ({
  status,
  body: buildErrorBody(false, INTERNAL_SERVER_ERROR_CODE, INTERNAL_SERVER_ERROR_MESSAGE),
});

const createInternalOrpcError = (cause: unknown): ORPCError<string, unknown> =>
  new ORPCError(INTERNAL_SERVER_ERROR_CODE, {
    message: INTERNAL_SERVER_ERROR_MESSAGE,
    cause,
  });

const extractOrpcErrorCode = (response: unknown): string => {
  if (typeof response === 'object' && response !== null) {
    const candidate: unknown = Reflect.get(response, 'code');
    if (typeof candidate === 'string' && candidate.length > 0) {
      return candidate;
    }
  }
  return INTERNAL_SERVER_ERROR_CODE;
};

const extractOrpcErrorDefined = (response: unknown): boolean =>
  typeof response === 'object' && response !== null && Reflect.get(response, 'defined') === true;

const isOrpcError = (error: unknown): error is ORPCError<string, unknown> =>
  error instanceof ORPCError;

const toOrpcError = (error: AppError): ORPCError<AppErrorCode, unknown> =>
  new ORPCError(error.code, {
    message: error.message,
    data: error.data,
    cause: error.cause,
  });

const normalizeForOrpc = (error: unknown): ORPCError<string, unknown> => {
  if (error instanceof AppError) {
    return toOrpcError(error);
  }
  if (isOrpcError(error)) {
    if (!error.defined && resolveErrorStatus(error.code) >= SERVER_ERROR_THRESHOLD) {
      return createInternalOrpcError(error);
    }
    return error;
  }
  return createInternalOrpcError(error);
};

const classifyHttpError = (error: unknown): ResolvedHttpError => {
  if (error instanceof AppError) {
    return {
      status: error.status,
      body: buildErrorBody(true, error.code, error.message, error.data),
    };
  }

  if (isOrpcError(error)) {
    const status = resolveErrorStatus(error.code);
    if (!error.defined && status >= SERVER_ERROR_THRESHOLD) {
      return createInternalHttpError(status);
    }
    return {
      status,
      body: buildErrorBody(error.defined, error.code, error.message, error.data),
    };
  }

  if (error instanceof HttpException) {
    const status = error.getStatus();
    if (status >= SERVER_ERROR_THRESHOLD) {
      return createInternalHttpError(status);
    }

    const code = STANDARD_STATUS_TO_ERROR_CODE.get(status) ?? BAD_REQUEST_CODE;
    return {
      status,
      body: buildErrorBody(false, code, resolveStandardErrorMessage(code)),
    };
  }

  return createInternalHttpError();
};

@Injectable()
export class ErrorHandlerService {
  constructor(private readonly logger: AppLoggerService) {}

  translateForOrpc(error: unknown): ORPCError<string, unknown> {
    const translated = normalizeForOrpc(error);
    const defined = error instanceof AppError || (isOrpcError(error) && error.defined);
    this.observeError({
      originalError: error,
      errorCode: translated.code,
      status: resolveErrorStatus(translated.code),
      defined,
    });
    return translated;
  }

  resolveOrpcHttpException(exception: ORPCHttpException): {
    readonly status: number;
    readonly body: unknown;
  } {
    const status = exception.getStatus();
    const response = exception.getResponse();
    const defined = extractOrpcErrorDefined(response);
    if (status >= SERVER_ERROR_THRESHOLD && !defined) {
      const sanitized = createInternalHttpError(status);
      this.observeError({
        originalError: exception,
        errorCode: sanitized.body.code,
        status: sanitized.status,
        defined: false,
      });
      return sanitized;
    }

    this.observeError({
      originalError: exception,
      errorCode: extractOrpcErrorCode(response),
      status,
      defined,
    });
    return { status, body: response };
  }

  resolveHttpError(error: unknown): ResolvedHttpError {
    const resolved = classifyHttpError(error);
    this.observeError({
      originalError: error,
      errorCode: resolved.body.code,
      status: resolved.status,
      defined: resolved.body.defined,
    });
    return resolved;
  }

  writeNodeErrorResponse(req: IncomingMessage, res: ServerResponse, error: unknown): void {
    const resolved = this.resolveHttpError(error);
    const shouldCloseKeepAlive =
      resolved.status === ERROR_STATUS_MAP.PAYLOAD_TOO_LARGE ||
      resolved.status === ERROR_STATUS_MAP.UNSUPPORTED_MEDIA_TYPE;
    if (shouldCloseKeepAlive && req.httpVersionMajor === 1) {
      res.setHeader('Connection', 'close');
    }
    res.statusCode = resolved.status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(resolved.body));
  }

  private observeError(params: {
    readonly originalError: unknown;
    readonly errorCode: string;
    readonly status: number;
    readonly defined: boolean;
  }): void {
    const requestContext = getRequestContext();
    // 仅已建模错误与 5xx 写入 errorCode，避免未匹配路由 404/405 污染 business_rejection 指标分桶。
    if (requestContext && (params.defined || params.status >= SERVER_ERROR_THRESHOLD)) {
      requestContext.errorCode ??= params.errorCode;
    }

    if (params.status < SERVER_ERROR_THRESHOLD) {
      return;
    }

    if (requestContext) {
      requestContext.systemError = true;
      if (requestContext.errorObserved) {
        return;
      }
      requestContext.errorObserved = true;
      if (requestContext.span) {
        requestContext.span.recordException({
          name: params.originalError instanceof Error ? params.originalError.name : 'Error',
          message: '服务端请求处理失败',
        });
      }
    }

    this.logger.error('服务端请求处理异常', {
      event: 'server.error',
      error: params.originalError,
    });
  }
}
