import { ORPCError } from '@orpc/server';

import {
  AppErrorCode,
  COMMON_ERRORS,
  DOMAIN_ERRORS,
  ERROR_STATUS_MAP,
} from '@moelian/contracts/errors';

const ALL_ERROR_DEFINITIONS: Readonly<Record<AppErrorCode, { readonly message: string }>> = {
  ...COMMON_ERRORS,
  ...DOMAIN_ERRORS,
};

export interface AppDomainErrorOptions {
  readonly data?: unknown;
  readonly cause?: unknown;
}

export class AppDomainError extends Error {
  readonly code: AppErrorCode;
  readonly status: number;
  readonly data: unknown;

  constructor(code: AppErrorCode, message?: string, options?: AppDomainErrorOptions) {
    const resolvedMessage = message ?? ALL_ERROR_DEFINITIONS[code].message;
    super(resolvedMessage, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'AppDomainError';
    this.code = code;
    this.status = ERROR_STATUS_MAP[code] ?? 500;
    this.data = options?.data;
  }
}

export const toOrpcError = (error: AppDomainError): ORPCError<AppErrorCode, unknown> =>
  new ORPCError(error.code, {
    message: error.message,
    data: error.data,
    cause: error.cause,
  });
