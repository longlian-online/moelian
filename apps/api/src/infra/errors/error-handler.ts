import type { IncomingMessage, ServerResponse } from 'node:http';

import { HttpException, Injectable } from '@nestjs/common';
import type { ORPCHttpException } from '@orpc/nest';
import { ORPCError } from '@orpc/server';
import type { ORPCErrorJSON } from '@orpc/server';

import {
  COMMON_ERRORS,
  ERROR_STATUS_MAP,
  isCommonErrorCode,
  resolveErrorStatus,
  STANDARD_STATUS_TO_ERROR_CODE,
} from '@moelian/contracts/errors';
import type { AppErrorCode, CommonErrorCode } from '@moelian/contracts/errors';

import { AppLoggerService } from '../observability/logger.service.ts';
import { getRequestContext } from '../observability/request-context.ts';
import { AppError } from './app-error.ts';

export interface ResolvedHttpError {
  readonly status: number;
  readonly body: Readonly<ORPCErrorJSON<string, unknown>>;
}

const INTERNAL_ERROR_CODE: CommonErrorCode = 'INTERNAL_SERVER_ERROR';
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
  body: buildErrorBody(false, INTERNAL_ERROR_CODE, COMMON_ERRORS[INTERNAL_ERROR_CODE].message),
});

const extractOrpcErrorCode = (response: unknown): string => {
  if (typeof response === 'object' && response !== null) {
    const candidate: unknown = Reflect.get(response, 'code');
    if (typeof candidate === 'string' && candidate.length > 0) {
      return candidate;
    }
  }
  return INTERNAL_ERROR_CODE;
};

const isOrpcError = (error: unknown): error is ORPCError<string, unknown> =>
  error instanceof ORPCError;

export const toOrpcError = (error: AppError): ORPCError<AppErrorCode, unknown> =>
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
    return error;
  }
  return new ORPCError(INTERNAL_ERROR_CODE, {
    message: COMMON_ERRORS[INTERNAL_ERROR_CODE].message,
    cause: error,
  });
};

const classifyHttpError = (error: unknown): ResolvedHttpError => {
  if (error instanceof AppError) {
    return {
      status: error.status,
      body: buildErrorBody(true, error.code, error.message, error.data),
    };
  }

  if (isOrpcError(error)) {
    return {
      status: resolveErrorStatus(error.code),
      body: buildErrorBody(error.defined, error.code, error.message, error.data),
    };
  }

  if (error instanceof HttpException) {
    const status = error.getStatus();
    if (status >= SERVER_ERROR_THRESHOLD) {
      return createInternalHttpError(status);
    }

    const standardCode = STANDARD_STATUS_TO_ERROR_CODE.get(status);
    if (standardCode && isCommonErrorCode(standardCode)) {
      return {
        status,
        body: buildErrorBody(true, standardCode, COMMON_ERRORS[standardCode].message),
      };
    }

    const fallbackCode = standardCode ?? 'BAD_REQUEST';
    return {
      status,
      body: buildErrorBody(false, fallbackCode, new ORPCError(fallbackCode).message),
    };
  }

  return createInternalHttpError();
};

@Injectable()
export class ErrorHandlerService {
  constructor(private readonly logger: AppLoggerService) {}

  translateForOrpc(error: unknown): ORPCError<string, unknown> {
    const translated = normalizeForOrpc(error);
    this.observeError({
      originalError: error,
      errorCode: translated.code,
      status: resolveErrorStatus(translated.code),
    });
    return translated;
  }

  observeOrpcHttpException(exception: ORPCHttpException): void {
    this.observeError({
      originalError: exception,
      errorCode: extractOrpcErrorCode(exception.getResponse()),
      status: exception.getStatus(),
    });
  }

  resolveHttpError(error: unknown): ResolvedHttpError {
    const resolved = classifyHttpError(error);
    this.observeError({
      originalError: error,
      errorCode: resolved.body.code,
      status: resolved.status,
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
  }): void {
    const requestContext = getRequestContext();
    if (requestContext) {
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
