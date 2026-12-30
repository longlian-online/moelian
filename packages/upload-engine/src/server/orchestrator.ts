/**
 * 服务端上传存储编排器（UploadStorageOrchestrator），基于 ObjectStoragePort 执行纯存储操作。
 * 负责章节对象清单与小说索引核验、并发带重试的章节目录转正、单资源校验、index.json 写入与前缀分批清理。
 */

import PQueue from 'p-queue';
import pRetry from 'p-retry';

import {
  ContentType,
  NOVEL_INDEX_FILENAME,
  NOVEL_INDEX_MAX_BYTES,
} from '@moelian/contracts/common';
import type { NovelIndexBlock } from '@moelian/contracts/common';

import {
  extractFileStem,
  normalizeStorageKey,
  normalizeStoragePrefix,
  parseAndValidateNovelIndex,
  validateNovelIndexBlocks,
} from '../core/index.ts';
import type {
  NovelIndexValidationIssueCode,
  NovelIndexValidationResult,
  PromoteFileMapping,
} from '../core/index.ts';
import type { ObjectStoragePort, StorageDirectoryObject } from './storage-port.ts';

const DEFAULT_PROMOTE_CONCURRENCY = 3;
const DEFAULT_DELETE_BATCH_LIMIT = 1000;
const DEFAULT_COPY_RETRIES = 2;
const DEFAULT_COPY_MIN_TIMEOUT_MS = 200;
const DEFAULT_COPY_MAX_TIMEOUT_MS = 2000;
const NOVEL_INDEX_CONTENT_TYPE = 'application/json; charset=utf-8';
const BYTES_PER_MIB = 1024 * 1024;
const TEXT_ENCODER = new TextEncoder();

const OBJECT_MISMATCH_MESSAGE = '文件缺失或大小不符，请重试上传';
const NOVEL_INDEX_MISSING_MESSAGE = '小说索引缺失';
const NOVEL_INDEX_TOO_LARGE_MESSAGE = `小说索引不能超过${NOVEL_INDEX_MAX_BYTES / BYTES_PER_MIB}MB`;
const VALID_CONTENT_TYPES: ReadonlySet<string> = new Set(Object.values(ContentType));

export const UPLOAD_ORCHESTRATOR_ERROR_CODES = {
  PROMOTE_INVALID_PLAN: 'PROMOTE_INVALID_PLAN',
  PROMOTE_COPY_FAILED: 'PROMOTE_COPY_FAILED',
  PROMOTE_VERIFICATION_FAILED: 'PROMOTE_VERIFICATION_FAILED',
} as const;

export type UploadOrchestratorErrorCode =
  (typeof UPLOAD_ORCHESTRATOR_ERROR_CODES)[keyof typeof UPLOAD_ORCHESTRATOR_ERROR_CODES];

const VERIFY_CHAPTER_FAILURE_REASONS = {
  EMPTY_MANIFEST: 'empty_manifest',
  MISSING_OBJECT: 'missing_object',
  SIZE_MISMATCH: 'size_mismatch',
  OBJECT_COUNT_MISMATCH: 'object_count_mismatch',
  MISSING_NOVEL_INDEX: 'missing_novel_index',
  NOVEL_INDEX_TOO_LARGE: 'novel_index_too_large',
  INVALID_NOVEL_INDEX_JSON: 'invalid_novel_index_json',
  INVALID_NOVEL_INDEX_SCHEMA: 'invalid_novel_index_schema',
  MISSING_NOVEL_IMAGE_REF: 'missing_novel_image_ref',
} as const;

export type VerifyChapterFailureReason =
  (typeof VERIFY_CHAPTER_FAILURE_REASONS)[keyof typeof VERIFY_CHAPTER_FAILURE_REASONS];

const VERIFY_SINGLE_ASSET_FAILURE_REASONS = {
  MISSING: 'missing',
  SIZE_MISMATCH: 'size_mismatch',
} as const;

export type VerifySingleAssetFailureReason =
  (typeof VERIFY_SINGLE_ASSET_FAILURE_REASONS)[keyof typeof VERIFY_SINGLE_ASSET_FAILURE_REASONS];

const WRITE_NOVEL_INDEX_FAILURE_REASONS = {
  INVALID_SCHEMA: 'invalid_schema',
  INDEX_TOO_LARGE: 'index_too_large',
  MISSING_IMAGE_REF: 'missing_image_ref',
} as const;

export type WriteNovelIndexFailureReason =
  (typeof WRITE_NOVEL_INDEX_FAILURE_REASONS)[keyof typeof WRITE_NOVEL_INDEX_FAILURE_REASONS];

const CHAPTER_NOVEL_ISSUE_REASON_MAP = {
  INVALID_JSON: VERIFY_CHAPTER_FAILURE_REASONS.INVALID_NOVEL_INDEX_JSON,
  INVALID_SCHEMA: VERIFY_CHAPTER_FAILURE_REASONS.INVALID_NOVEL_INDEX_SCHEMA,
  INDEX_TOO_LARGE: VERIFY_CHAPTER_FAILURE_REASONS.NOVEL_INDEX_TOO_LARGE,
  MISSING_IMAGE_REF: VERIFY_CHAPTER_FAILURE_REASONS.MISSING_NOVEL_IMAGE_REF,
} as const satisfies Readonly<Record<NovelIndexValidationIssueCode, VerifyChapterFailureReason>>;

const WRITE_NOVEL_ISSUE_REASON_MAP = {
  INVALID_JSON: WRITE_NOVEL_INDEX_FAILURE_REASONS.INVALID_SCHEMA,
  INVALID_SCHEMA: WRITE_NOVEL_INDEX_FAILURE_REASONS.INVALID_SCHEMA,
  INDEX_TOO_LARGE: WRITE_NOVEL_INDEX_FAILURE_REASONS.INDEX_TOO_LARGE,
  MISSING_IMAGE_REF: WRITE_NOVEL_INDEX_FAILURE_REASONS.MISSING_IMAGE_REF,
} as const satisfies Readonly<Record<NovelIndexValidationIssueCode, WriteNovelIndexFailureReason>>;

type NovelIndexValidationFailure = Extract<NovelIndexValidationResult, { valid: false }>;

export interface UploadOrchestratorErrorOptions extends ErrorOptions {
  details?: Record<string, unknown>;
}

/** 编排器结构化业务异常，携带明确错误码与可选诊断详情（不暴露存储凭证）。 */
export class UploadOrchestratorError extends Error {
  readonly code: UploadOrchestratorErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(
    code: UploadOrchestratorErrorCode,
    message: string,
    options?: UploadOrchestratorErrorOptions,
  ) {
    super(message, options?.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'UploadOrchestratorError';
    this.code = code;
    if (options?.details !== undefined) {
      this.details = options.details;
    }
  }
}

export interface UploadStorageOrchestratorOptions {
  promoteConcurrency?: number;
  deleteBatchLimit?: number;
  copyRetries?: number;
  copyRetryMinTimeoutMs?: number;
  copyRetryMaxTimeoutMs?: number;
}

export interface ExpectedStorageFile {
  name: string;
  size: number;
}

export interface VerifyChapterObjectsInput {
  prefix: string;
  contentType: ContentType;
  files: Array<ExpectedStorageFile>;
  prefetchedObjects?: Array<StorageDirectoryObject>;
}

export interface VerifyChapterSuccess {
  ok: true;
  objects: Array<StorageDirectoryObject>;
  totalBytes: number;
  pageCount: number | null;
  wordCount: number | null;
}

export interface VerifyChapterFailure {
  ok: false;
  reason: VerifyChapterFailureReason;
  message: string;
  missingNames?: Array<string>;
  mismatchedNames?: Array<string>;
  missingImageRefs?: Array<string>;
}

export type VerifyChapterObjectsResult = VerifyChapterSuccess | VerifyChapterFailure;

export interface PromoteProgressEvent {
  completedCount: number;
  totalCount: number;
  file: PromoteFileMapping;
}

export interface PromoteChapterInput {
  sourcePrefix: string;
  destinationPrefix: string;
  files: Array<PromoteFileMapping>;
  preExistingFiles?: Array<ExpectedStorageFile>;
  onProgress?: (event: PromoteProgressEvent) => Promise<void> | void;
  signal?: AbortSignal;
}

export interface PromoteChapterResult {
  objects: Array<StorageDirectoryObject>;
  totalBytes: number;
}

export type VerifySingleAssetResult =
  | {
      ok: true;
      key: string;
      size: number;
      contentType?: string;
      etag?: string;
    }
  | {
      ok: false;
      reason: VerifySingleAssetFailureReason;
      key: string;
      expectedSize: number;
      actualSize: number | null;
    };

export type WriteNovelIndexResult =
  | {
      ok: true;
      key: string;
      size: number;
      wordCount: number;
    }
  | {
      ok: false;
      reason: WriteNovelIndexFailureReason;
      message: string;
      missingImageRefs?: Array<string>;
    };

/** 服务端存储编排器接口，封装不依赖数据库的章节/资源对象存储校验与操作原语。 */
export interface UploadStorageOrchestrator {
  /** 核验章节目录下全部对象存在、字节一致且无多余文件，小说额外校验 index.json 与插图引用闭合。 */
  verifyChapterObjects(input: VerifyChapterObjectsInput): Promise<VerifyChapterObjectsResult>;
  /** 并发复制章节文件至目标前缀（支持重试与进度回调），复制完成后复核目标目录全部文件一致性。 */
  promoteChapter(input: PromoteChapterInput): Promise<PromoteChapterResult>;
  /** 通过 HEAD 核验单个资源对象是否存在且字节大小与预期完全一致。 */
  verifySingleAsset(key: string, expectedSize: number): Promise<VerifySingleAssetResult>;
  /** 校验小说正文块结构与插图引用闭合后，将规范化 index.json 写入指定章节前缀。 */
  writeNovelIndex(
    prefix: string,
    blocks: Array<NovelIndexBlock>,
    existingImageStems: Set<string>,
  ): Promise<WriteNovelIndexResult>;
  /** 列出并按批量上限分片删除指定前缀下的全部存储对象（用于失败回滚或孤儿清理）。 */
  deletePrefix(prefix: string): Promise<void>;
}

interface DirectoryReconciliation {
  totalBytes: number;
  missingNames: Array<string>;
  mismatchedNames: Array<string>;
  extraKeys: Array<string>;
  hasCountMismatch: boolean;
}

/** 断言配置数值为 >= 1 的安全正整数，非法时抛出 RangeError。 */
const assertPositiveInteger = (value: number, label: string): void => {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`${label}必须为正整数`);
  }
};

/** 断言配置或文件大小数值为 >= 0 的安全非负整数，非法时抛出 RangeError。 */
const assertNonNegativeInteger = (value: number, label: string): void => {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${label}必须为非负整数`);
  }
};

/** 校验内容类型属于受支持的 ContentType 枚举值。 */
const assertValidContentType = (contentType: ContentType): void => {
  if (!VALID_CONTENT_TYPES.has(contentType)) {
    throw new RangeError(`不支持的内容类型: ${contentType}`);
  }
};

/** 判断单个存储文件名不含路径分隔符、相对跳转段或空字节。 */
const isSafeFileName = (name: string): boolean =>
  name.length > 0 &&
  name !== '.' &&
  name !== '..' &&
  !name.includes('/') &&
  !name.includes('\\') &&
  !name.includes('\0');

/** 透传取消原因或构造默认 AbortError，供转正中止时抛出。 */
const createAbortError = (reason: unknown): unknown =>
  reason !== undefined ? reason : new DOMException('转正操作已取消', 'AbortError');

/** 经函数读取 aborted 规避 TS 控制流跨 await 将并发变更的信号属性误收窄为常量 false。 */
const isSignalAborted = (signal: AbortSignal): boolean => signal.aborted;

/**
 * 在复制重试边界将对象存储驱动抛出的非 Error 拒绝值归一化为标准 Error。
 * 规避 p-retry@9 将非 Error 拒绝改写为不可重试 TypeError，同时保留 code/statusCode 摘要。
 */
const normalizeCopyError = (error: unknown): Error => {
  if (error instanceof Error) {
    return error;
  }
  if (typeof error === 'object' && error !== null) {
    const parts: Array<string> = [];
    if ('code' in error && (typeof error.code === 'string' || typeof error.code === 'number')) {
      parts.push(`code=${String(error.code)}`);
    }
    if ('statusCode' in error && typeof error.statusCode === 'number') {
      parts.push(`status=${error.statusCode}`);
    }
    if ('message' in error && typeof error.message === 'string' && error.message.length > 0) {
      parts.push(error.message);
    }
    const summary = parts.length > 0 ? parts.join(' ') : '对象存储复制失败';
    return new Error(summary, { cause: error });
  }
  return new Error(String(error), { cause: error });
};

/** 将核心层小说索引校验失败结果映射为指定场景（章节核验/索引写入）的失败载荷。 */
const mapNovelIndexFailure = <TReason extends string>(
  failure: NovelIndexValidationFailure,
  reasonMap: Readonly<Record<NovelIndexValidationIssueCode, TReason>>,
): {
  ok: false;
  reason: TReason;
  message: string;
  missingImageRefs?: Array<string>;
} => ({
  ok: false,
  reason: reasonMap[failure.code],
  message: failure.message,
  ...(failure.code === 'MISSING_IMAGE_REF' ? { missingImageRefs: failure.missingImageStems } : {}),
});

/** 比对预期文件清单与目录实际列举结果，统计总字节并识别缺失、体积不符及多余对象。 */
const reconcileDirectoryObjects = (
  normalizedPrefix: string,
  expectedFiles: Array<ExpectedStorageFile>,
  actualObjects: Array<StorageDirectoryObject>,
): DirectoryReconciliation => {
  const objectSizes = new Map(actualObjects.map((object) => [object.key, object.size]));
  const expectedKeys = new Set<string>();
  const missingNames: Array<string> = [];
  const mismatchedNames: Array<string> = [];
  let totalBytes = 0;

  for (const file of expectedFiles) {
    const key = `${normalizedPrefix}${file.name}`;
    expectedKeys.add(key);
    totalBytes += file.size;
    const actualSize = objectSizes.get(key);
    if (actualSize === undefined) {
      missingNames.push(file.name);
    } else if (actualSize !== file.size) {
      mismatchedNames.push(file.name);
    }
  }

  const extraKeys = actualObjects
    .filter((object) => !expectedKeys.has(object.key))
    .map((object) => object.key);
  const hasCountMismatch =
    actualObjects.length !== expectedFiles.length ||
    expectedKeys.size !== expectedFiles.length ||
    extraKeys.length > 0;

  return {
    totalBytes,
    missingNames,
    mismatchedNames,
    extraKeys,
    hasCountMismatch,
  };
};

/** 逐项校验待核验文件清单的文件名安全性与非负整数大小。 */
const assertValidExpectedFiles = (files: Array<ExpectedStorageFile>): void => {
  for (const file of files) {
    if (!isSafeFileName(file.name)) {
      throw new RangeError('待核验文件包含非法文件名');
    }
    assertNonNegativeInteger(file.size, 'file.size');
  }
};

/** 校验转正计划：禁止源与目标目录相同、清单为空、非法文件名或大小写冲突的目标重名。 */
const assertValidPromotePlan = (
  sourcePrefix: string,
  destinationPrefix: string,
  files: Array<PromoteFileMapping>,
  preExistingFiles: Array<ExpectedStorageFile> = [],
): void => {
  if (sourcePrefix === destinationPrefix) {
    throw new UploadOrchestratorError(
      UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_INVALID_PLAN,
      '转正源目录与目标目录不能相同',
    );
  }
  if (files.length === 0) {
    throw new UploadOrchestratorError(
      UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_INVALID_PLAN,
      '转正文件映射不能为空',
    );
  }

  const seenTargets = new Set<string>();
  for (const file of files) {
    if (
      !isSafeFileName(file.sourceName) ||
      !isSafeFileName(file.targetName) ||
      !Number.isSafeInteger(file.expectedSize) ||
      file.expectedSize < 0
    ) {
      throw new UploadOrchestratorError(
        UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_INVALID_PLAN,
        '转正文件映射包含非法文件名或大小',
      );
    }
    const lowerTarget = file.targetName.toLowerCase();
    if (seenTargets.has(lowerTarget)) {
      throw new UploadOrchestratorError(
        UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_INVALID_PLAN,
        '转正目标文件名重复',
      );
    }
    seenTargets.add(lowerTarget);
  }

  for (const file of preExistingFiles) {
    if (!isSafeFileName(file.name) || !Number.isSafeInteger(file.size) || file.size < 0) {
      throw new UploadOrchestratorError(
        UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_INVALID_PLAN,
        '转正预置文件清单包含非法文件名或大小',
      );
    }
    const lowerTarget = file.name.toLowerCase();
    if (seenTargets.has(lowerTarget)) {
      throw new UploadOrchestratorError(
        UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_INVALID_PLAN,
        '转正目标文件名重复',
      );
    }
    seenTargets.add(lowerTarget);
  }
};

/**
 * 创建服务端上传存储编排器实例，注入具体 ObjectStoragePort 并校验并发、分批与重试参数。
 * 对外提供章节核验、章节转正、单资源核验、小说索引写入与前缀清理 5 项存储编排能力。
 */
export const createUploadStorageOrchestrator = (
  storage: ObjectStoragePort,
  options?: UploadStorageOrchestratorOptions,
): UploadStorageOrchestrator => {
  const promoteConcurrency = options?.promoteConcurrency ?? DEFAULT_PROMOTE_CONCURRENCY;
  const deleteBatchLimit = options?.deleteBatchLimit ?? DEFAULT_DELETE_BATCH_LIMIT;
  const copyRetries = options?.copyRetries ?? DEFAULT_COPY_RETRIES;
  const copyRetryMinTimeoutMs = options?.copyRetryMinTimeoutMs ?? DEFAULT_COPY_MIN_TIMEOUT_MS;
  const copyRetryMaxTimeoutMs = options?.copyRetryMaxTimeoutMs ?? DEFAULT_COPY_MAX_TIMEOUT_MS;

  assertPositiveInteger(promoteConcurrency, 'promoteConcurrency');
  assertPositiveInteger(deleteBatchLimit, 'deleteBatchLimit');
  assertNonNegativeInteger(copyRetries, 'copyRetries');
  if (
    !Number.isFinite(copyRetryMinTimeoutMs) ||
    copyRetryMinTimeoutMs < 0 ||
    !Number.isFinite(copyRetryMaxTimeoutMs) ||
    copyRetryMaxTimeoutMs < copyRetryMinTimeoutMs
  ) {
    throw new RangeError('重试退避时间配置非法');
  }

  /**
   * 核验章节目录：比对预期清单与存储实际对象（存在性、大小、总数），漫画产出页数，小说额外读取校验 index.json。
   * 支持传入 prefetchedObjects 复用上游已列举的目录对象，避免重复 listDirectoryObjects 往返。
   */
  const verifyChapterObjects = async (
    input: VerifyChapterObjectsInput,
  ): Promise<VerifyChapterObjectsResult> => {
    const normalizedPrefix = normalizeStoragePrefix(input.prefix);
    assertValidContentType(input.contentType);

    if (input.files.length === 0) {
      return {
        ok: false,
        reason: VERIFY_CHAPTER_FAILURE_REASONS.EMPTY_MANIFEST,
        message: '待核验文件清单不能为空',
      };
    }

    assertValidExpectedFiles(input.files);

    const objects =
      input.prefetchedObjects ?? (await storage.listDirectoryObjects(normalizedPrefix));
    const reconciled = reconcileDirectoryObjects(normalizedPrefix, input.files, objects);

    if (reconciled.missingNames.length > 0) {
      return {
        ok: false,
        reason: VERIFY_CHAPTER_FAILURE_REASONS.MISSING_OBJECT,
        message: OBJECT_MISMATCH_MESSAGE,
        missingNames: reconciled.missingNames,
        ...(reconciled.mismatchedNames.length > 0
          ? { mismatchedNames: reconciled.mismatchedNames }
          : {}),
      };
    }

    if (reconciled.mismatchedNames.length > 0) {
      return {
        ok: false,
        reason: VERIFY_CHAPTER_FAILURE_REASONS.SIZE_MISMATCH,
        message: OBJECT_MISMATCH_MESSAGE,
        mismatchedNames: reconciled.mismatchedNames,
      };
    }

    if (reconciled.hasCountMismatch) {
      return {
        ok: false,
        reason: VERIFY_CHAPTER_FAILURE_REASONS.OBJECT_COUNT_MISMATCH,
        message: '目录对象数量与清单不一致，请重试上传',
      };
    }

    if (input.contentType === ContentType.Manga) {
      return {
        ok: true,
        objects,
        totalBytes: reconciled.totalBytes,
        pageCount: input.files.length,
        wordCount: null,
      };
    }

    const indexFile = input.files.find((file) => file.name === NOVEL_INDEX_FILENAME);
    if (!indexFile) {
      return {
        ok: false,
        reason: VERIFY_CHAPTER_FAILURE_REASONS.MISSING_NOVEL_INDEX,
        message: NOVEL_INDEX_MISSING_MESSAGE,
      };
    }
    if (indexFile.size > NOVEL_INDEX_MAX_BYTES) {
      return {
        ok: false,
        reason: VERIFY_CHAPTER_FAILURE_REASONS.NOVEL_INDEX_TOO_LARGE,
        message: NOVEL_INDEX_TOO_LARGE_MESSAGE,
      };
    }

    const rawText = await storage.readTextObject(
      `${normalizedPrefix}${NOVEL_INDEX_FILENAME}`,
      NOVEL_INDEX_MAX_BYTES,
    );
    if (rawText === null) {
      return {
        ok: false,
        reason: VERIFY_CHAPTER_FAILURE_REASONS.MISSING_NOVEL_INDEX,
        message: NOVEL_INDEX_MISSING_MESSAGE,
      };
    }

    const imageStems = new Set(
      input.files
        .filter((file) => file.name !== NOVEL_INDEX_FILENAME)
        .map((file) => extractFileStem(file.name)),
    );
    const validated = parseAndValidateNovelIndex(rawText, imageStems);
    if (!validated.valid) {
      return mapNovelIndexFailure(validated, CHAPTER_NOVEL_ISSUE_REASON_MAP);
    }

    return {
      ok: true,
      objects,
      totalBytes: reconciled.totalBytes,
      pageCount: null,
      wordCount: validated.wordCount,
    };
  };

  /**
   * 并发带重试地将源目录映射文件复制至目标目录，支持外部 AbortSignal 与进度回调并在末尾全量复核目标目录。
   * 任一复制或进度回调失败时通过内部 AbortController 短路剩余任务，避免残留挂起 Promise。
   */
  const promoteChapter = async (input: PromoteChapterInput): Promise<PromoteChapterResult> => {
    const sourcePrefix = normalizeStoragePrefix(input.sourcePrefix);
    const destinationPrefix = normalizeStoragePrefix(input.destinationPrefix);
    const preExistingFiles = input.preExistingFiles ?? [];
    assertValidPromotePlan(sourcePrefix, destinationPrefix, input.files, preExistingFiles);

    const externalSignal = input.signal;
    if (externalSignal?.aborted) {
      throw createAbortError(externalSignal.reason);
    }

    const controller = new AbortController();
    const handleExternalAbort = (): void => {
      controller.abort(externalSignal?.reason);
    };
    externalSignal?.addEventListener('abort', handleExternalAbort, { once: true });

    const queue = new PQueue({ concurrency: promoteConcurrency });
    let completedCount = 0;
    const failureState: {
      progressError?: { value: unknown };
      copyError?: { value: unknown };
    } = {};

    // 不调用 queue.clear()，靠 controller.signal 在入口短路，保证 Promise.all 在途收敛且永不悬挂。
    const tasks = input.files.map((file) =>
      queue.add(async () => {
        if (isSignalAborted(controller.signal)) {
          return;
        }
        const sourceKey = `${sourcePrefix}${file.sourceName}`;
        const destinationKey = `${destinationPrefix}${file.targetName}`;
        try {
          await pRetry(
            async () => {
              try {
                await storage.copyObject(sourceKey, destinationKey);
              } catch (rawError: unknown) {
                throw normalizeCopyError(rawError);
              }
            },
            {
              retries: copyRetries,
              minTimeout: copyRetryMinTimeoutMs,
              maxTimeout: copyRetryMaxTimeoutMs,
              signal: controller.signal,
            },
          );
        } catch (error: unknown) {
          if (!isSignalAborted(controller.signal)) {
            failureState.copyError ??= { value: error };
            controller.abort(error);
          }
          return;
        }

        if (isSignalAborted(controller.signal)) {
          return;
        }

        completedCount += 1;
        if (input.onProgress) {
          try {
            await input.onProgress({
              completedCount,
              totalCount: input.files.length,
              file,
            });
          } catch (error: unknown) {
            failureState.progressError ??= { value: error };
            if (!isSignalAborted(controller.signal)) {
              controller.abort(error);
            }
          }
        }
      }),
    );

    try {
      await Promise.all(tasks);
    } finally {
      externalSignal?.removeEventListener('abort', handleExternalAbort);
    }

    if (failureState.progressError !== undefined) {
      throw failureState.progressError.value;
    }
    if (externalSignal?.aborted) {
      throw createAbortError(externalSignal.reason);
    }
    if (failureState.copyError !== undefined) {
      throw new UploadOrchestratorError(
        UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_COPY_FAILED,
        '正式资源复制失败，请重试确认',
        { cause: failureState.copyError.value },
      );
    }

    const destinationObjects = await storage.listDirectoryObjects(destinationPrefix);
    const expectedFiles: Array<ExpectedStorageFile> = [
      ...input.files.map((file) => ({
        name: file.targetName,
        size: file.expectedSize,
      })),
      ...preExistingFiles,
    ];
    const reconciled = reconcileDirectoryObjects(
      destinationPrefix,
      expectedFiles,
      destinationObjects,
    );

    if (
      reconciled.missingNames.length > 0 ||
      reconciled.mismatchedNames.length > 0 ||
      reconciled.hasCountMismatch
    ) {
      throw new UploadOrchestratorError(
        UPLOAD_ORCHESTRATOR_ERROR_CODES.PROMOTE_VERIFICATION_FAILED,
        '正式产物核验失败，文件缺失或大小不符',
        {
          details: {
            destinationPrefix,
            expectedCount: expectedFiles.length,
            actualCount: destinationObjects.length,
            missingTargets: reconciled.missingNames,
            mismatchedTargets: reconciled.mismatchedNames,
            extraTargets: reconciled.extraKeys,
          },
        },
      );
    }

    return {
      objects: destinationObjects,
      totalBytes: reconciled.totalBytes,
    };
  };

  /** 通过 HEAD 核验单个资源对象是否存在且字节大小与预期完全一致，返回元信息或结构化失败原因。 */
  const verifySingleAsset = async (
    key: string,
    expectedSize: number,
  ): Promise<VerifySingleAssetResult> => {
    const normalizedKey = normalizeStorageKey(key);
    assertNonNegativeInteger(expectedSize, 'expectedSize');

    const head = await storage.headObject(normalizedKey);
    if (head === null) {
      return {
        ok: false,
        reason: VERIFY_SINGLE_ASSET_FAILURE_REASONS.MISSING,
        key: normalizedKey,
        expectedSize,
        actualSize: null,
      };
    }
    if (head.size !== expectedSize) {
      return {
        ok: false,
        reason: VERIFY_SINGLE_ASSET_FAILURE_REASONS.SIZE_MISMATCH,
        key: normalizedKey,
        expectedSize,
        actualSize: head.size,
      };
    }
    return {
      ok: true,
      key: normalizedKey,
      size: head.size,
      ...(head.contentType !== undefined ? { contentType: head.contentType } : {}),
      ...(head.etag !== undefined ? { etag: head.etag } : {}),
    };
  };

  /** 校验小说索引块与插图引用闭合后，编码并写入规范化 index.json 至目标前缀。 */
  const writeNovelIndex = async (
    prefix: string,
    blocks: Array<NovelIndexBlock>,
    existingImageStems: Set<string>,
  ): Promise<WriteNovelIndexResult> => {
    const normalizedPrefix = normalizeStoragePrefix(prefix);
    const validated = validateNovelIndexBlocks(blocks, existingImageStems);
    if (!validated.valid) {
      return mapNovelIndexFailure(validated, WRITE_NOVEL_ISSUE_REASON_MAP);
    }

    const bytes = TEXT_ENCODER.encode(JSON.stringify(validated.blocks));
    const key = `${normalizedPrefix}${NOVEL_INDEX_FILENAME}`;
    await storage.putObject(key, bytes, NOVEL_INDEX_CONTENT_TYPE);
    return {
      ok: true,
      key,
      size: bytes.byteLength,
      wordCount: validated.wordCount,
    };
  };

  /** 列出并按批量上限分片顺序删除指定前缀下全部对象，目录为空时静默返回。 */
  const deletePrefix = async (prefix: string): Promise<void> => {
    const normalizedPrefix = normalizeStoragePrefix(prefix);
    const objects = await storage.listDirectoryObjects(normalizedPrefix);
    if (objects.length === 0) {
      return;
    }
    for (let offset = 0; offset < objects.length; offset += deleteBatchLimit) {
      const batch = objects.slice(offset, offset + deleteBatchLimit).map((item) => item.key);
      // oxlint-disable-next-line eslint/no-await-in-loop -- 按对象存储单次批量上限分批顺序删除，中途失败立即中止
      await storage.deleteObjects(batch);
    }
  };

  return {
    verifyChapterObjects,
    promoteChapter,
    verifySingleAsset,
    writeNovelIndex,
    deletePrefix,
  };
};
