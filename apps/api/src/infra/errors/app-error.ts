import { APP_ERRORS, ERROR_STATUS_MAP } from '@moelian/contracts/errors';
import type { AppErrorCode } from '@moelian/contracts/errors';

export interface AppErrorOptions extends ErrorOptions {
  readonly data?: unknown;
}

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly status: number;
  readonly data: unknown;

  constructor(code: AppErrorCode, message?: string, options?: AppErrorOptions) {
    super(
      message ?? APP_ERRORS[code].message,
      options?.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = 'AppError';
    this.code = code;
    this.status = ERROR_STATUS_MAP[code];
    this.data = options?.data;
  }
}
