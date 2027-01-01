import type { ContentType, NovelIndexBlock } from '@moelian/contracts/common';

import type { PromoteFileMapping } from '../../core/manifest.ts';
import type { StorageDirectoryObject } from '../storage-port.ts';

export const UPLOAD_ORCHESTRATOR_ERROR_CODES = {
  PROMOTE_INVALID_PLAN: 'PROMOTE_INVALID_PLAN',
  PROMOTE_COPY_FAILED: 'PROMOTE_COPY_FAILED',
  PROMOTE_VERIFICATION_FAILED: 'PROMOTE_VERIFICATION_FAILED',
} as const;

export type UploadOrchestratorErrorCode =
  (typeof UPLOAD_ORCHESTRATOR_ERROR_CODES)[keyof typeof UPLOAD_ORCHESTRATOR_ERROR_CODES];

export const VERIFY_CHAPTER_FAILURE_REASONS = {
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

export const VERIFY_SINGLE_ASSET_FAILURE_REASONS = {
  MISSING: 'missing',
  SIZE_MISMATCH: 'size_mismatch',
} as const;

export type VerifySingleAssetFailureReason =
  (typeof VERIFY_SINGLE_ASSET_FAILURE_REASONS)[keyof typeof VERIFY_SINGLE_ASSET_FAILURE_REASONS];

export const WRITE_NOVEL_INDEX_FAILURE_REASONS = {
  INVALID_SCHEMA: 'invalid_schema',
  INDEX_TOO_LARGE: 'index_too_large',
  MISSING_IMAGE_REF: 'missing_image_ref',
} as const;

export type WriteNovelIndexFailureReason =
  (typeof WRITE_NOVEL_INDEX_FAILURE_REASONS)[keyof typeof WRITE_NOVEL_INDEX_FAILURE_REASONS];

export interface UploadOrchestratorErrorOptions extends ErrorOptions {
  details?: Record<string, unknown>;
}

/**
 * {@link UploadStorageOrchestrator.promoteChapter} 失败时抛出的结构化错误。
 *
 * 消费方可按 `code` 精确区分「计划参数非法（`PROMOTE_INVALID_PLAN`）」、「复制重试耗尽（`PROMOTE_COPY_FAILED`）」
 * 与「复制后目标目录二次核验不匹配（`PROMOTE_VERIFICATION_FAILED`）」，并通过 `cause` / `details` 排查明细。
 */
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

/** {@link createUploadStorageOrchestrator} 的运行期调优选项。 */
export interface UploadStorageOrchestratorOptions {
  /**
   * 写时复制转正时的单章最大并发复制数（须为正整数）。
   *
   * @default 3
   */
  promoteConcurrency?: number;

  /**
   * `deletePrefix` 单次批量删除的对象上限（须为正整数，匹配腾讯云 COS 单次上限）。
   *
   * @default 1000
   */
  deleteBatchLimit?: number;

  /**
   * 单文件复制失败后的额外重试次数（非负整数，`0` 表示不重试）。
   *
   * @default 2
   */
  copyRetries?: number;

  /**
   * 复制重试的最小退避间隔（单位：ms，须为非负有限数）。
   *
   * @default 200
   */
  copyRetryMinTimeoutMs?: number;

  /**
   * 复制重试的最大退避间隔（单位：ms，须 `>= copyRetryMinTimeoutMs`）。
   *
   * @default 2000
   */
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

/** 章节写时复制转正输入参数。 */
export interface PromoteChapterInput {
  /** 原章节所在存储目录前缀（须与 `destinationPrefix` 不同）。 */
  sourcePrefix: string;
  /** 新建不可变目标目录前缀（通常含全新 UUIDv7）。 */
  destinationPrefix: string;
  /** 需从源目录复制到目标目录的保留文件映射列表。 */
  files: Array<PromoteFileMapping>;
  /** 复制前已由客户端直传到目标目录的新增文件清单，将与复制结果一起参与目标目录全量核验。 */
  preExistingFiles?: Array<ExpectedStorageFile>;
  /** 每完成一个文件复制后的进度回调；若回调抛错将中止剩余复制任务并原样透传异常。 */
  onProgress?: (event: PromoteProgressEvent) => Promise<void> | void;
  /** 外部取消信号；触发后短路尚未开始的复制任务并等待在途任务干净收敛。 */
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

/**
 * 服务端对象存储一致性编排器契约。
 *
 * 错误处理策略按语义分治：
 * - 校验类与索引写入方法（`verifyChapterObjects`、`verifySingleAsset`、`writeNovelIndex`）返回可穷举判别联合，不以异常表达预期内校验失败；
 * - 写时复制与目录回收（`promoteChapter`、`deletePrefix`）在计划非法或存储写入/删除失败时直接抛出异常。
 */
export interface UploadStorageOrchestrator {
  /**
   * 核验浏览器直传后的章节目录完整性，确保落盘产物与申报清单逐字节一致。
   *
   * 执行步骤：
   * 1. 列举 `prefix` 下全部对象，对账缺失文件、字节数偏差与多余脏对象；
   * 2. 漫画章节直接返回真实页数 `pageCount`；
   * 3. 小说章节额外限量读取 `index.json`，校验 Schema、体积上限与全部插图 stem 引用闭合，并计算正文字数 `wordCount`。
   *
   * @returns 判别联合结果；`ok: false` 时通过 `reason`、`message` 及差异明细告知具体失败原因
   */
  verifyChapterObjects(input: VerifyChapterObjectsInput): Promise<VerifyChapterObjectsResult>;

  /**
   * 执行章节写时复制（Copy-on-Write）转正，用于漫画在线理图与小说在线改字。
   *
   * 按 `promoteConcurrency` 并发将 `files` 从 `sourcePrefix` 复制至全新 `destinationPrefix`
   * （单文件自带指数退避重试，遇外部 `signal` 或首个错误时短路后续任务并等在途收敛）；
   * 全部复制完成后自动列出目标目录，将复制结果与 `preExistingFiles` 联合执行全量二次核验。
   *
   * @throws {UploadOrchestratorError} 当计划非法、复制重试耗尽或目标目录核验不匹配时抛出
   * @throws {unknown} 当 `onProgress` 回调主动抛错或外部 `signal` 触发取消时原样透传对应原因
   */
  promoteChapter(input: PromoteChapterInput): Promise<PromoteChapterResult>;

  /**
   * 经 `headObject` 核验单个直传资产（封面、头像等）是否真实落盘且字节数完全匹配。
   *
   * @returns 判别联合结果；缺失或大小不符时返回结构化 `reason` 与 `actualSize`
   */
  verifySingleAsset(key: string, expectedSize: number): Promise<VerifySingleAssetResult>;

  /**
   * 校验小说正文块数组与插图引用闭合后，以 UTF-8 JSON 覆盖写入 `{prefix}index.json`。
   *
   * 校验不通过时不触发任何对象存储写入，保证不会写出断链或超限索引文件。
   *
   * @param existingImageStems 目标目录内实际可用的插图文件 stem 集合（不含扩展名）
   * @returns 写入成功时返回完整键名、落盘字节数与最新正文字数
   */
  writeNovelIndex(
    prefix: string,
    blocks: Array<NovelIndexBlock>,
    existingImageStems: Set<string>,
  ): Promise<WriteNovelIndexResult>;

  /**
   * 递归清空指定前缀目录下的全部对象，用于定时回收过期或被替换的 `Pending` 目录。
   *
   * 按 `deleteBatchLimit`（默认 `1000`）顺序分批调用 `deleteObjects`；目录为空时直接返回，
   * 任一批次失败立即中止并抛出底层异常（由下次定时任务幂等续删）。
   */
  deletePrefix(prefix: string): Promise<void>;
}
