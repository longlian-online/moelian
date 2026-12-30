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

export interface UploadStorageOrchestrator {
  verifyChapterObjects(input: VerifyChapterObjectsInput): Promise<VerifyChapterObjectsResult>;
  promoteChapter(input: PromoteChapterInput): Promise<PromoteChapterResult>;
  verifySingleAsset(key: string, expectedSize: number): Promise<VerifySingleAssetResult>;
  writeNovelIndex(
    prefix: string,
    blocks: Array<NovelIndexBlock>,
    existingImageStems: Set<string>,
  ): Promise<WriteNovelIndexResult>;
  deletePrefix(prefix: string): Promise<void>;
}
