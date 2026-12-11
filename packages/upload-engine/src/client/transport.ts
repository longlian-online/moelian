import { APP_ERROR_MESSAGES } from '@moelian/contracts/common';
import type {
  AdminResourceUploadType,
  AppErrorCode,
  ChapterUploadFile,
  SingleAssetAllowedExt,
} from '@moelian/contracts/common';

import { isUploadAbortError } from './xhr-put.ts';

export interface InitChapterUploadInput {
  workId: number;
  targetChapterId?: number;
  title?: string;
  files: Array<ChapterUploadFile>;
}

export interface ChapterUploadFileSlot {
  storageName: string;
  size: number;
  url: string;
}

export interface InitChapterUploadOutput {
  resourceId: number;
  originalProductId: number | null;
  files: Array<ChapterUploadFileSlot>;
}

export interface PresignChapterUploadInput {
  workId: number;
  resourceId: number;
  storageNames: Array<string>;
}

export interface PresignedChapterUploadSlot {
  storageName: string;
  url: string;
}

export interface PresignChapterUploadOutput {
  resourceId: number;
  files: Array<PresignedChapterUploadSlot>;
}

export interface CommitChapterUploadInput {
  workId: number;
  resourceId: number;
  title?: string;
  targetChapterId?: number;
  originalProductId?: number | null;
  files: Array<ChapterUploadFile>;
  autoPublish?: boolean;
  publishWork?: boolean;
}

export interface CommitChapterUploadOutput {
  chapterId: number;
  workId: number;
  title: string;
  pageCount: number | null;
  wordCount: number | null;
  published: boolean;
  workPublished: boolean;
}

export interface CreateAssetResourceInput {
  type: AdminResourceUploadType;
  ext: SingleAssetAllowedExt;
  size: number;
}

export interface CreateAssetResourceOutput {
  id: number;
  url: string;
}

export interface VerifyAssetResourceOutput {
  id: number;
  url: string;
  verified: true;
}

export interface PutProgressEvent {
  loaded: number;
  total: number;
}

export interface PutObjectInput {
  url: string;
  blob: Blob;
  contentType: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onProgress?: (event: PutProgressEvent) => void;
}

export interface UploadTransport {
  initChapterUpload: (
    input: InitChapterUploadInput,
    signal?: AbortSignal,
  ) => Promise<InitChapterUploadOutput>;
  presignChapterUpload: (
    input: PresignChapterUploadInput,
    signal?: AbortSignal,
  ) => Promise<PresignChapterUploadOutput>;
  commitChapterUpload: (
    input: CommitChapterUploadInput,
    signal?: AbortSignal,
  ) => Promise<CommitChapterUploadOutput>;
  createAssetResource: (
    input: CreateAssetResourceInput,
    signal?: AbortSignal,
  ) => Promise<CreateAssetResourceOutput>;
  verifyAssetResource: (
    resourceId: number,
    signal?: AbortSignal,
  ) => Promise<VerifyAssetResourceOutput>;
  putObject?: (input: PutObjectInput) => Promise<void>;
}

const HTTP_CLIENT_ERROR_MIN = 400;
const HTTP_CLIENT_ERROR_MAX = 499;
const RETRYABLE_CLIENT_ERROR_STATUSES: ReadonlySet<number> = new Set([408, 429]);

const NON_RETRYABLE_DOMAIN_CODE_LIST = [
  'UPLOAD_STATE_CONFLICT',
  'UPLOAD_PRODUCT_INVALID',
  'CHAPTER_TITLE_CONFLICT',
  'RESOURCE_NOT_UPLOADED',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'ADMIN_DISABLED',
  'BAD_REQUEST',
  'PAYLOAD_TOO_LARGE',
  'NOT_FOUND',
] as const satisfies ReadonlyArray<AppErrorCode>;

type NonRetryableDomainCode = (typeof NON_RETRYABLE_DOMAIN_CODE_LIST)[number];

export const NON_RETRYABLE_DOMAIN_CODES: ReadonlySet<string> = new Set(
  NON_RETRYABLE_DOMAIN_CODE_LIST,
);

const SENSITIVE_URL_PATTERN = /(?:https?:)?\/\/\S+/gi;
const SENSITIVE_QUERY_SECRET_PATTERN =
  /([?&]?(?:q-signature|q-ak|q-sign-time|q-key-time|q-header-list|q-url-param-list|x-cos-security-token|x-amz-signature|x-amz-credential|x-amz-security-token|token|signature)=)[^&\s]+/gi;
export const DEFAULT_UPLOAD_ERROR_MESSAGE = '上传操作失败，请稍后重试';
export const UPLOAD_CANCELLED_MESSAGE = '上传已取消';

export class UploadEngineLocalError extends Error {
  readonly nonRetryable = true;
  readonly code?: string;

  constructor(message: string, options?: ErrorOptions & { code?: string }) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'UploadEngineLocalError';
    if (options?.code !== undefined) {
      this.code = options.code;
    }
  }
}

class NormalizedTransportError extends Error {
  readonly code?: string;
  readonly status?: number;

  constructor(message: string, options: { cause: unknown; code?: string; status?: number }) {
    super(message, { cause: options.cause });
    this.name = 'NormalizedTransportError';
    if (options.code !== undefined) {
      this.code = options.code;
    }
    if (options.status !== undefined) {
      this.status = options.status;
    }
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isNonRetryableDomainCode = (code: string): code is NonRetryableDomainCode =>
  NON_RETRYABLE_DOMAIN_CODES.has(code);

export const sanitizeErrorMessage = (rawMessage: string): string =>
  rawMessage
    .replace(SENSITIVE_URL_PATTERN, '[已脱敏链接]')
    .replace(SENSITIVE_QUERY_SECRET_PATTERN, '$1[已脱敏]')
    .trim();

export const extractTransportErrorCode = (error: unknown): string | undefined => {
  if (!isRecord(error)) {
    return undefined;
  }
  if (typeof error.code === 'string' && error.code.length > 0) {
    return error.code;
  }
  if (isRecord(error.data) && typeof error.data.code === 'string' && error.data.code.length > 0) {
    return error.data.code;
  }
  return undefined;
};

export const extractTransportErrorStatus = (error: unknown): number | undefined => {
  if (!isRecord(error)) {
    return undefined;
  }
  if (typeof error.status === 'number' && Number.isFinite(error.status)) {
    return error.status;
  }
  if (typeof error.statusCode === 'number' && Number.isFinite(error.statusCode)) {
    return error.statusCode;
  }
  return undefined;
};

// p-retry@9 会把非 Error 拒绝改写为不可重试 TypeError，需在回调边界统一转为标准 Error。
export const normalizeTransportError = (error: unknown): Error => {
  if (error instanceof Error) {
    return error;
  }
  if (isRecord(error)) {
    const rawMessage =
      typeof error.message === 'string' && error.message.trim().length > 0
        ? error.message.trim()
        : DEFAULT_UPLOAD_ERROR_MESSAGE;
    return new NormalizedTransportError(rawMessage, {
      cause: error,
      code: extractTransportErrorCode(error),
      status: extractTransportErrorStatus(error),
    });
  }
  return new Error(
    typeof error === 'string' && error.trim().length > 0
      ? error.trim()
      : DEFAULT_UPLOAD_ERROR_MESSAGE,
    {
      cause: error,
    },
  );
};

export const isNonRetryableTransportError = (
  error: unknown,
  signal?: AbortSignal,
  isFatalAuthError?: (err: unknown) => boolean,
): boolean => {
  if (isUploadAbortError(error, signal)) {
    return true;
  }
  if (error instanceof UploadEngineLocalError) {
    return true;
  }
  if (isFatalAuthError?.(error) === true) {
    return true;
  }
  const code = extractTransportErrorCode(error);
  if (code !== undefined && NON_RETRYABLE_DOMAIN_CODES.has(code)) {
    return true;
  }
  const status = extractTransportErrorStatus(error);
  if (
    status !== undefined &&
    status >= HTTP_CLIENT_ERROR_MIN &&
    status <= HTTP_CLIENT_ERROR_MAX &&
    !RETRYABLE_CLIENT_ERROR_STATUSES.has(status)
  ) {
    return true;
  }
  return false;
};

export const defaultFormatErrorMessage = (error: unknown): string => {
  if (isUploadAbortError(error)) {
    return UPLOAD_CANCELLED_MESSAGE;
  }
  if (error instanceof UploadEngineLocalError) {
    const sanitized = sanitizeErrorMessage(error.message);
    return sanitized.length > 0 ? sanitized : DEFAULT_UPLOAD_ERROR_MESSAGE;
  }
  const code = extractTransportErrorCode(error);
  if (code !== undefined && isNonRetryableDomainCode(code)) {
    return APP_ERROR_MESSAGES[code];
  }
  const rawMessage =
    error instanceof Error
      ? error.message
      : isRecord(error) && typeof error.message === 'string'
        ? error.message
        : '';
  const sanitized = sanitizeErrorMessage(rawMessage);
  return sanitized.length > 0 ? sanitized : DEFAULT_UPLOAD_ERROR_MESSAGE;
};
