import pRetry from 'p-retry';

import { APP_ERROR_MESSAGES } from '@moelian/contracts/common';
import type {
  AdminResourceUploadType,
  AppErrorCode,
  ChapterUploadFile,
  SingleAssetAllowedExt,
} from '@moelian/contracts/common';

import {
  DEFAULT_UPLOAD_ERROR_MESSAGE,
  extractErrorCode,
  extractErrorStatus,
  isUploadAbortError,
  normalizeThrownError,
  sanitizeErrorMessage,
  UPLOAD_CANCELLED_MESSAGE,
} from '../../core/upload-utils.ts';
import { UploadEngineLocalError } from '../shared/errors.ts';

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
  // 未提供时默认走 xhrPutObject，测试环境可注入内存替身。
  putObject?: (input: PutObjectInput) => Promise<void>;
}

export type TransportRetrier = <TResult>(
  fn: (attemptNumber: number) => Promise<TResult>,
  signal: AbortSignal,
) => Promise<TResult>;

const HTTP_CLIENT_ERROR_MIN = 400;
const HTTP_CLIENT_ERROR_MAX = 499;
const RETRYABLE_CLIENT_ERROR_STATUSES: ReadonlySet<number> = new Set([408, 429]);
const DEFAULT_TRANSPORT_RETRIES = 2;
const RETRY_BACKOFF_FACTOR = 2;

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

const isNonRetryableDomainCode = (code: string): code is NonRetryableDomainCode =>
  NON_RETRYABLE_DOMAIN_CODES.has(code);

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
  const code = extractErrorCode(error);
  if (code !== undefined && NON_RETRYABLE_DOMAIN_CODES.has(code)) {
    return true;
  }
  const status = extractErrorStatus(error);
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

export const createTransportRetrier = (options: {
  retryMinTimeoutMs: number;
  isFatalAuthError?: (error: unknown) => boolean;
}): TransportRetrier => {
  const { retryMinTimeoutMs, isFatalAuthError } = options;
  return <TResult>(
    fn: (attemptNumber: number) => Promise<TResult>,
    signal: AbortSignal,
  ): Promise<TResult> =>
    pRetry(
      async (attemptNumber) => {
        try {
          return await fn(attemptNumber);
        } catch (rawError: unknown) {
          throw normalizeThrownError(rawError);
        }
      },
      {
        retries: DEFAULT_TRANSPORT_RETRIES,
        factor: RETRY_BACKOFF_FACTOR,
        randomize: true,
        minTimeout: retryMinTimeoutMs,
        signal,
        shouldRetry: ({ error }) => !isNonRetryableTransportError(error, signal, isFatalAuthError),
      },
    );
};

export const defaultFormatErrorMessage = (error: unknown): string => {
  if (isUploadAbortError(error)) {
    return UPLOAD_CANCELLED_MESSAGE;
  }
  if (error instanceof UploadEngineLocalError) {
    const sanitized = sanitizeErrorMessage(error.message);
    return sanitized.length > 0 ? sanitized : DEFAULT_UPLOAD_ERROR_MESSAGE;
  }
  const code = extractErrorCode(error);
  if (code !== undefined && isNonRetryableDomainCode(code)) {
    return APP_ERROR_MESSAGES[code];
  }
  const rawMessage =
    error instanceof Error
      ? error.message
      : typeof error === 'object' &&
          error !== null &&
          'message' in error &&
          typeof error.message === 'string'
        ? error.message
        : '';
  const sanitized = sanitizeErrorMessage(rawMessage);
  return sanitized.length > 0 ? sanitized : DEFAULT_UPLOAD_ERROR_MESSAGE;
};
