import { HttpException } from '@nestjs/common';

import { COMMON_ERRORS, ERROR_STATUS_MAP } from '@moelian/contracts/errors';

import { getRequestContext } from '../observability/request-context.ts';

export type SecurityErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'TOO_MANY_REQUESTS'
  | 'PAYLOAD_TOO_LARGE'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'BAD_REQUEST';

export interface SecurityErrorBody {
  readonly defined: true;
  readonly code: SecurityErrorCode;
  readonly status: number;
  readonly message: string;
}

export const buildSecurityErrorBody = (
  code: SecurityErrorCode,
  customMessage?: string,
): SecurityErrorBody => {
  const requestContext = getRequestContext();
  if (requestContext) {
    requestContext.errorCode = code;
  }
  const status = ERROR_STATUS_MAP[code] ?? 500;
  const message = customMessage ?? COMMON_ERRORS[code].message;
  return {
    defined: true,
    code,
    status,
    message,
  };
};

export const createSecurityHttpException = (
  code: SecurityErrorCode,
  customMessage?: string,
): HttpException => {
  const body = buildSecurityErrorBody(code, customMessage);
  return new HttpException(body, body.status);
};
