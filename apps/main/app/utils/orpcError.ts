import { isORPCErrorJson, ORPCError, ResponseError } from '@orpc/client';

import { APP_ERROR_MESSAGES } from '@moelian/contracts/common';
import type { AppErrorCode } from '@moelian/contracts/common';
import { resolveErrorStatus } from '@moelian/contracts/errors';

const POSITIVE_INT_STRING_RE = /^\d+$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isKnownAppErrorCode = (code: string): code is AppErrorCode =>
  Object.hasOwn(APP_ERROR_MESSAGES, code);

export const extractOrpcErrorCode = (error: unknown): string | undefined => {
  if (error instanceof ORPCError && typeof error.code === 'string') {
    return error.code;
  }
  if (isORPCErrorJson(error)) {
    return error.code;
  }
  if (isRecord(error) && isORPCErrorJson(error.data)) {
    return error.data.code;
  }
  return undefined;
};

export const extractOrpcErrorStatus = (error: unknown): number | undefined => {
  if (error instanceof ResponseError) {
    return error.response.status;
  }
  if (error instanceof ORPCError) {
    if (error.cause instanceof ResponseError) {
      return error.cause.response.status;
    }
    return typeof error.code === 'string' ? resolveErrorStatus(error.code) : undefined;
  }
  if (isORPCErrorJson(error)) {
    return resolveErrorStatus(error.code);
  }
  if (isRecord(error)) {
    if (isORPCErrorJson(error.data)) {
      return resolveErrorStatus(error.data.code);
    }
    if (typeof error.statusCode === 'number' && Number.isFinite(error.statusCode)) {
      return error.statusCode;
    }
    if (typeof error.status === 'number' && Number.isFinite(error.status)) {
      return error.status;
    }
  }
  return undefined;
};

const parsePositiveSeconds = (value: unknown): number | null => {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.max(1, Math.ceil(value));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (POSITIVE_INT_STRING_RE.test(trimmed)) {
      const parsed = Number(trimmed);
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.ceil(parsed);
      }
    }
  }
  return null;
};

const extractOrpcErrorData = (error: unknown): Record<string, unknown> | null => {
  const dataSource: unknown =
    error instanceof ORPCError
      ? error.data
      : isORPCErrorJson(error)
        ? error.data
        : isRecord(error) && isORPCErrorJson(error.data)
          ? error.data.data
          : undefined;
  return isRecord(dataSource) ? dataSource : null;
};

export const isRateLimitedError = (error: unknown): boolean =>
  extractOrpcErrorCode(error) === 'TOO_MANY_REQUESTS' || extractOrpcErrorStatus(error) === 429;

export const extractRateLimitScope = (error: unknown): 'ip' | 'global' | null => {
  const dataSource = extractOrpcErrorData(error);
  const scope = dataSource?.scope;
  return scope === 'ip' || scope === 'global' ? scope : null;
};

export const extractRetryAfterSeconds = (error: unknown): number | null => {
  const dataSource = extractOrpcErrorData(error);
  if (dataSource) {
    const fromData = parsePositiveSeconds(dataSource.retryAfterSeconds);
    if (fromData !== null) {
      return fromData;
    }
  }

  const responseError =
    error instanceof ResponseError
      ? error
      : error instanceof ORPCError && error.cause instanceof ResponseError
        ? error.cause
        : null;
  if (responseError) {
    const rawHeader = responseError.response.headers['retry-after'];
    const headerValue = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
    const fromHeader = parsePositiveSeconds(headerValue);
    if (fromHeader !== null) {
      return fromHeader;
    }
  }

  return null;
};

export const formatRetryAfterMessage = (seconds: number | null): string => {
  if (seconds === null) {
    return '操作过于频繁，请稍后再试';
  }
  if (seconds >= 60) {
    return `操作过于频繁，请约 ${Math.ceil(seconds / 60)} 分钟后重试`;
  }
  return `操作过于频繁，请 ${seconds} 秒后重试`;
};

export const resolveOrpcErrorMessage = (error: unknown, fallback = '操作失败，请重试'): string => {
  const code = extractOrpcErrorCode(error);
  if (code === 'TOO_MANY_REQUESTS' || (!code && extractOrpcErrorStatus(error) === 429)) {
    return formatRetryAfterMessage(extractRetryAfterSeconds(error));
  }
  if (error instanceof ORPCError && error.defined && error.message.trim().length > 0) {
    return error.message;
  }
  if (code && isKnownAppErrorCode(code)) {
    return APP_ERROR_MESSAGES[code];
  }
  return fallback;
};
