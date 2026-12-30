/**
 * 传输层抽象契约与错误分类/归一化模块，隔离上传引擎与具体后端 RPC 客户端（如 oRPC）。
 * 定义 5 个后端直传协议方法，并负责区分可重试网络错误、不可重试领域错误与脱敏文案格式化。
 */

import { APP_ERROR_MESSAGES } from '@moelian/contracts/common';
import type {
  AdminResourceUploadType,
  AppErrorCode,
  ChapterUploadFile,
  SingleAssetAllowedExt,
} from '@moelian/contracts/common';

import {
  DEFAULT_UPLOAD_ERROR_MESSAGE,
  isUploadAbortError,
  sanitizeErrorMessage,
  UPLOAD_CANCELLED_MESSAGE,
} from '../core/upload-utils.ts';

export { DEFAULT_UPLOAD_ERROR_MESSAGE, sanitizeErrorMessage } from '../core/upload-utils.ts';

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

/** 上传引擎依赖的后端协议与对象存储直传抽象端口（由宿主应用注入实现）。 */
export interface UploadTransport {
  /** 初始化单章上传会话，校验清单并返回 resourceId 与各文件首批预签名 PUT URL。 */
  initChapterUpload: (
    input: InitChapterUploadInput,
    signal?: AbortSignal,
  ) => Promise<InitChapterUploadOutput>;
  /** 为未上传完的文件续签新的预签名 PUT URL（用于重试或临近签名有效期）。 */
  presignChapterUpload: (
    input: PresignChapterUploadInput,
    signal?: AbortSignal,
  ) => Promise<PresignChapterUploadOutput>;
  /** 通知后端核验全部对象落盘并原子提交章节入库（可选自动发布章节/作品）。 */
  commitChapterUpload: (
    input: CommitChapterUploadInput,
    signal?: AbortSignal,
  ) => Promise<CommitChapterUploadOutput>;
  /** 申请后台单资源（封面/头像等）预签名上传槽位与资源 ID。 */
  createAssetResource: (
    input: CreateAssetResourceInput,
    signal?: AbortSignal,
  ) => Promise<CreateAssetResourceOutput>;
  /** 通知后端核验单资源对象已上传完成并返回可访问读取 URL。 */
  verifyAssetResource: (
    resourceId: number,
    signal?: AbortSignal,
  ) => Promise<VerifyAssetResourceOutput>;
  /** 可选自定义 PUT 直传实现（测试注入用，未提供时默认走 xhrPutObject）。 */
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

/** 客户端本地预检或状态约束触发的不可重试领域异常。 */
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

/** 将非 Error 结构的传输层错误对象包装为保留 code/status 的标准 Error。 */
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

/** 类型守卫：判断未知值为非空对象以便安全读取错误字段。 */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** 类型守卫：判断错误码属于明确不可重试的业务领域错误集合。 */
const isNonRetryableDomainCode = (code: string): code is NonRetryableDomainCode =>
  NON_RETRYABLE_DOMAIN_CODES.has(code);

/** 从顶层 error.code 或嵌套 error.data.code 中提取结构化后端业务错误码。 */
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

/** 从 error.status 或 error.statusCode 中提取有限 HTTP 状态码。 */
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

/**
 * 在重试边界将任意拒绝值归一化为标准 Error，同时保留原始 code/status 元数据。
 * 规避 p-retry@9 将非 Error 拒绝直接改写为不可重试 TypeError 的行为。
 */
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

/**
 * 判断传输异常是否应立即终止重试（中止信号、本地错误、致命鉴权失效、领域错误或非 408/429 的 4xx）。
 * 返回 false 时由 p-retry 按指数退避自动重试（如网络抖动、5xx、408、429）。
 */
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

/** 默认错误文案格式化：取消归类、领域码映射权威中文提示，并对 URL 与签名参数脱敏。 */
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
