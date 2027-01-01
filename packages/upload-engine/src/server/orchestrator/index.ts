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

/**
 * 创建服务端对象存储一致性编排器（`@moelian/upload-engine/server` 核心入口）。
 *
 * 在浏览器直传架构下，文件字节流绕过业务后端直达对象存储；本编排器负责在服务端收口全部
 * 跨多对象存储规则，并与数据库事务、鉴权及 NestJS 框架完全解耦：
 * - **落盘验收**：`verifyChapterObjects` / `verifySingleAsset` 在提交入库前核对对象存在性、字节数与小说插图闭合；
 * - **写时复制转正**：`promoteChapter` 并发复制保留文件到全新不可变目录（内置重试与取消收敛），复制后二次全量对账；
 * - **小说改字与垃圾回收**：`writeNovelIndex` 校验后写回 `index.json`，`deletePrefix` 按厂商上限分批清空过期目录。
 *
 * 实例完全无状态，推荐在 DI 容器（如 `StorageModule`）中单例创建；单测可直接注入纯内存 {@link ObjectStoragePort}。
 *
 * @param storage 厂商无关的对象存储十原语实现（COS、本地驱动或内存替身）
 * @param options 并发度、批量删除上限与复制重试退避配置（均有生产安全默认值）
 * @returns 无状态的对象存储编排器实例
 * @throws {RangeError} 当 `promoteConcurrency`、`deleteBatchLimit`、`copyRetries` 或退避区间配置非法时抛出
 *
 * @example
 * ```ts
 * const orchestrator = createUploadStorageOrchestrator(storagePort, {
 *   promoteConcurrency: 3,
 *   deleteBatchLimit: 1000,
 *   copyRetries: 2,
 * });
 *
 * const verification = await orchestrator.verifyChapterObjects({
 *   prefix: 'ExtractManga/work-12/0195.../',
 *   contentType: ContentType.Manga,
 *   files: [{ name: '000001.webp', size: 184_320 }],
 * });
 * if (!verification.ok) {
 *   throw new AppError('UPLOAD_PRODUCT_INVALID', verification.message);
 * }
 * ```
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
