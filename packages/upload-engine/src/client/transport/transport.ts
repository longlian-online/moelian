import pRetry from 'p-retry';

import type {
  AdminResourceUploadType,
  AppErrorCode,
  ChapterUploadFile,
  SingleAssetAllowedExt,
} from '@moelian/contracts/common';
import { APP_ERROR_MESSAGES } from '@moelian/contracts/common';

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

/**
 * 引擎与业务后端及对象存储通信的传输反转端口。
 *
 * 将 `@moelian/upload-engine/client` 与具体 RPC 框架（如 oRPC）和浏览器 XHR 实现彻底隔离：
 * 生产环境由消费端（`apps/admin`）注入 oRPC 适配器；单测可直接注入纯内存传输替身覆盖全链路。
 *
 * 实现契约：
 * - 所有方法须透传可选 `signal`，在中止时尽快中断底层请求；
 * - 后端返回的业务错误码（如 `UPLOAD_STATE_CONFLICT`）与 HTTP 状态码应保留在抛出错误上，以便引擎自动决定重试或重建会话。
 */
export interface UploadTransport {
  /**
   * 向后端登记标准化章节文件清单，创建 `Pending` 资源并领回首批 5 分钟预签名 `PUT` 槽位。
   *
   * 单章替换模式下同时返回 `originalProductId` 乐观锁快照，供后续 `commitChapterUpload` 校验并发冲突。
   */
  initChapterUpload: (
    input: InitChapterUploadInput,
    signal?: AbortSignal,
  ) => Promise<InitChapterUploadOutput>;

  /** 为尚未传完的剩余文件批量续签 5 分钟预签名 `PUT` 地址，并刷新服务端 `Pending` 资源租期。 */
  presignChapterUpload: (
    input: PresignChapterUploadInput,
    signal?: AbortSignal,
  ) => Promise<PresignChapterUploadOutput>;

  /** 全部文件直传完毕后通知后端执行对象存储目录核验，并在数据库事务内原子激活资源、落库章节。 */
  commitChapterUpload: (
    input: CommitChapterUploadInput,
    signal?: AbortSignal,
  ) => Promise<CommitChapterUploadOutput>;

  /** 为单图资产申请 `Pending` 资源记录与单个 5 分钟预签名 `PUT` 直传地址。 */
  createAssetResource: (
    input: CreateAssetResourceInput,
    signal?: AbortSignal,
  ) => Promise<CreateAssetResourceOutput>;

  /** 通知后端经 `headObject` 核验已直传的单图对象字节数，成功后返回可绑定的资源与预览地址。 */
  verifyAssetResource: (
    resourceId: number,
    signal?: AbortSignal,
  ) => Promise<VerifyAssetResourceOutput>;

  /**
   * 底层对象存储 `PUT` 执行器（支持流式上传进度回调与取消中止）。
   *
   * @default xhrPutObject
   */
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
