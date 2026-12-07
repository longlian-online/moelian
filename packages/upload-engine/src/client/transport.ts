import type {
  AdminResourceUploadType,
  ContentType,
  SingleAssetAllowedExt,
  StagingFileEntry,
  SuggestedWorkMeta,
} from '@moelian/contracts/common';

import { isUploadAbortError } from './xhr-put.ts';

// TODO(upload-engine, Slice 4): StagingUnit 状态与 DTO 在 Slice 4 落齐服务端契约后对齐收口。
export type StagingUnitTransportStatus =
  | 'Uploading'
  | 'Ready'
  | 'Promoted'
  | 'Discarded'
  | 'Expired';

export interface CreateStagingUnitInput {
  readonly requestId: string;
  readonly batchKey?: string;
  readonly sourceBundleName?: string;
  readonly contentType: ContentType;
  readonly workId?: number;
  readonly targetChapterId?: number;
  readonly title: string;
  readonly sortHint?: number;
  readonly suggestedMeta?: SuggestedWorkMeta;
  readonly files: ReadonlyArray<StagingFileEntry>;
}

export interface StagingUnitUploadFileSlot {
  readonly fileId: string;
  readonly storageName: string;
  readonly size: number;
  readonly uploaded: boolean;
  readonly url: string | null;
}

export interface StagingUnitTransportView {
  readonly id: string;
  readonly status: StagingUnitTransportStatus;
  readonly version: number;
  readonly expiresAt: string;
  readonly files: ReadonlyArray<StagingUnitUploadFileSlot>;
}

export type CreateStagingUnitOutput = StagingUnitTransportView;
export type GetStagingUnitOutput = StagingUnitTransportView;

export interface SealStagingUnitOutput {
  readonly id: string;
  readonly status: StagingUnitTransportStatus;
  readonly version: number;
  readonly expiresAt: string;
  readonly pageCount: number | null;
  readonly wordCount: number | null;
}

export interface PromoteStagingUnitInput {
  readonly version: number;
  readonly workId: number;
  readonly title?: string;
  readonly targetChapterId?: number;
  readonly autoPublish?: boolean;
  readonly publishWork?: boolean;
}

export interface PromoteStagingUnitOutput {
  readonly unitId: string;
  readonly chapterId: number;
  readonly pageCount: number | null;
  readonly wordCount: number | null;
  readonly published: boolean;
  readonly workPublished: boolean;
}

export interface DiscardStagingUnitOutput {
  readonly id: string;
  readonly discarded: boolean;
}

export interface CreateAssetResourceInput {
  readonly type: AdminResourceUploadType;
  readonly ext: SingleAssetAllowedExt;
  readonly size: number;
}

export interface CreateAssetResourceOutput {
  readonly id: number;
  readonly url: string;
}

export interface VerifyAssetResourceOutput {
  readonly id: number;
  readonly url: string;
  readonly verified: true;
}

export interface PutProgressEvent {
  readonly loaded: number;
  readonly total: number;
}

export interface PutObjectInput {
  readonly url: string;
  readonly blob: Blob;
  readonly contentType: string;
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly onProgress?: (event: PutProgressEvent) => void;
}

export interface UploadTransport {
  readonly createStagingUnit: (
    input: CreateStagingUnitInput,
    signal?: AbortSignal,
  ) => Promise<CreateStagingUnitOutput>;
  readonly getStagingUnit: (unitId: string, signal?: AbortSignal) => Promise<GetStagingUnitOutput>;
  readonly sealStagingUnit: (
    unitId: string,
    signal?: AbortSignal,
  ) => Promise<SealStagingUnitOutput>;
  readonly promoteStagingUnit: (
    unitId: string,
    input: PromoteStagingUnitInput,
    signal?: AbortSignal,
  ) => Promise<PromoteStagingUnitOutput>;
  readonly discardStagingUnit: (
    unitId: string,
    signal?: AbortSignal,
  ) => Promise<DiscardStagingUnitOutput>;
  readonly createAssetResource: (
    input: CreateAssetResourceInput,
    signal?: AbortSignal,
  ) => Promise<CreateAssetResourceOutput>;
  readonly verifyAssetResource: (
    resourceId: number,
    signal?: AbortSignal,
  ) => Promise<VerifyAssetResourceOutput>;
  readonly putObject?: (input: PutObjectInput) => Promise<void>;
}

const HTTP_CLIENT_ERROR_MIN = 400;
const HTTP_CLIENT_ERROR_MAX = 499;
const RETRYABLE_CLIENT_ERROR_STATUSES: ReadonlySet<number> = new Set([408, 429]);

// 为保持 src/client 彻底零 @orpc/* 类型依赖，键集与 @moelian/contracts/errors 的编译期及运行期子集校验放在 tests/client/ 守护。
export const CONTRACT_NON_RETRYABLE_ERROR_MESSAGES = {
  UPLOAD_STATE_CONFLICT: '暂存单元状态已变更，请刷新后重试',
  REQUEST_ID_CONFLICT: '上传请求标识冲突，请重新发起上传',
  UPLOAD_PRODUCT_INVALID: '上传产物校验未通过，请检查文件后重试',
  CHAPTER_TITLE_CONFLICT: '章节标题与已有章节冲突',
  UNAUTHORIZED: '登录状态已失效，请重新登录',
  FORBIDDEN: '当前账号无权执行该上传操作',
  ADMIN_DISABLED: '当前管理员账号已被停用',
  BAD_REQUEST: '上传请求参数无效',
  PAYLOAD_TOO_LARGE: '上传内容超出服务端允许上限',
  NOT_FOUND: '目标资源或作品不存在',
} as const;

// TODO(upload-engine, Slice 4): 将 STAGING_UNIT_EXPIRED 与 RESOURCE_NOT_UPLOADED 收口至 @moelian/contracts/errors。
const PENDING_STAGING_NON_RETRYABLE_ERROR_MESSAGES = {
  STAGING_UNIT_EXPIRED: '暂存上传已过期，请重新选择文件上传',
  RESOURCE_NOT_UPLOADED: '资源文件尚未上传完成或大小不符',
} as const;

const NON_RETRYABLE_DOMAIN_CODE_MESSAGES = {
  ...CONTRACT_NON_RETRYABLE_ERROR_MESSAGES,
  ...PENDING_STAGING_NON_RETRYABLE_ERROR_MESSAGES,
} as const;

type NonRetryableDomainCode = keyof typeof NON_RETRYABLE_DOMAIN_CODE_MESSAGES;

export const NON_RETRYABLE_DOMAIN_CODES: ReadonlySet<string> = new Set(
  Object.keys(NON_RETRYABLE_DOMAIN_CODE_MESSAGES),
);

const SENSITIVE_URL_PATTERN = /(?:https?:)?\/\/\S+/gi;
const SENSITIVE_QUERY_SECRET_PATTERN =
  /([?&]?(?:q-signature|q-ak|q-sign-time|q-key-time|q-header-list|q-url-param-list|x-cos-security-token|x-amz-signature|x-amz-credential|x-amz-security-token|token|signature)=)[^&\s]+/gi;
const DEFAULT_ERROR_MESSAGE = '上传操作失败，请稍后重试';

export class UploadEngineLocalError extends Error {
  readonly nonRetryable = true;
  readonly code?: string;

  constructor(message: string, options?: ErrorOptions & { readonly code?: string }) {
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

  constructor(
    message: string,
    options: { readonly cause: unknown; readonly code?: string; readonly status?: number },
  ) {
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

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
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
        : DEFAULT_ERROR_MESSAGE;
    return new NormalizedTransportError(rawMessage, {
      cause: error,
      code: extractTransportErrorCode(error),
      status: extractTransportErrorStatus(error),
    });
  }
  return new Error(
    typeof error === 'string' && error.trim().length > 0 ? error.trim() : DEFAULT_ERROR_MESSAGE,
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
    return '上传已取消';
  }
  if (error instanceof UploadEngineLocalError) {
    const sanitized = sanitizeErrorMessage(error.message);
    return sanitized.length > 0 ? sanitized : DEFAULT_ERROR_MESSAGE;
  }
  const code = extractTransportErrorCode(error);
  if (code !== undefined && isNonRetryableDomainCode(code)) {
    return NON_RETRYABLE_DOMAIN_CODE_MESSAGES[code];
  }
  const rawMessage =
    error instanceof Error
      ? error.message
      : isRecord(error) && typeof error.message === 'string'
        ? error.message
        : '';
  const sanitized = sanitizeErrorMessage(rawMessage);
  return sanitized.length > 0 ? sanitized : DEFAULT_ERROR_MESSAGE;
};
