import {
  DEFAULT_UPLOAD_ERROR_MESSAGE,
  isUploadAbortError,
  sanitizeErrorMessage,
} from '../../core/upload-utils.ts';

export class UploadEngineLocalError extends Error {
  readonly code?: string;

  constructor(message: string, options?: ErrorOptions & { code?: string }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'UploadEngineLocalError';
    if (options?.code !== undefined) {
      this.code = options.code;
    }
  }
}

export const toThrownError = (error: unknown): Error =>
  error instanceof Error ? error : new UploadEngineLocalError(String(error), { cause: error });

export const sanitizeClientError = (error: unknown, signal: AbortSignal): unknown => {
  if (isUploadAbortError(error, signal)) {
    return error;
  }
  if (error instanceof Error) {
    const cleaned = sanitizeErrorMessage(error.message);
    if (cleaned !== error.message) {
      return new UploadEngineLocalError(cleaned || DEFAULT_UPLOAD_ERROR_MESSAGE, { cause: error });
    }
  }
  return error;
};
