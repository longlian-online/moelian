import type { ObjectStoragePort } from '../storage-port.ts';
import { promoteChapterObjects } from './promote-chapter.ts';
import { assertNonNegativeInteger, assertPositiveInteger } from './reconcile.ts';
import {
  deleteStoragePrefix,
  verifySingleAssetObject,
  writeNovelIndexObject,
} from './storage-ops.ts';
import type { UploadStorageOrchestrator, UploadStorageOrchestratorOptions } from './types.ts';
import { verifyChapterStorageObjects } from './verify-chapter.ts';

export { UPLOAD_ORCHESTRATOR_ERROR_CODES, UploadOrchestratorError } from './types.ts';
export type {
  ExpectedStorageFile,
  PromoteChapterInput,
  PromoteChapterResult,
  PromoteProgressEvent,
  UploadOrchestratorErrorCode,
  UploadOrchestratorErrorOptions,
  UploadStorageOrchestrator,
  UploadStorageOrchestratorOptions,
  VerifyChapterFailure,
  VerifyChapterFailureReason,
  VerifyChapterObjectsInput,
  VerifyChapterObjectsResult,
  VerifyChapterSuccess,
  VerifySingleAssetFailureReason,
  VerifySingleAssetResult,
  WriteNovelIndexFailureReason,
  WriteNovelIndexResult,
} from './types.ts';

const DEFAULT_PROMOTE_CONCURRENCY = 3;
const DEFAULT_DELETE_BATCH_LIMIT = 1000;
const DEFAULT_COPY_RETRIES = 2;
const DEFAULT_COPY_MIN_TIMEOUT_MS = 200;
const DEFAULT_COPY_MAX_TIMEOUT_MS = 2000;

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

  const promoteConfig = {
    promoteConcurrency,
    copyRetries,
    copyRetryMinTimeoutMs,
    copyRetryMaxTimeoutMs,
  };

  return {
    verifyChapterObjects: (input) => verifyChapterStorageObjects(storage, input),
    promoteChapter: (input) => promoteChapterObjects(storage, promoteConfig, input),
    verifySingleAsset: (key, expectedSize) => verifySingleAssetObject(storage, key, expectedSize),
    writeNovelIndex: (prefix, blocks, existingImageStems) =>
      writeNovelIndexObject(storage, prefix, blocks, existingImageStems),
    deletePrefix: (prefix) => deleteStoragePrefix(storage, prefix, deleteBatchLimit),
  };
};
