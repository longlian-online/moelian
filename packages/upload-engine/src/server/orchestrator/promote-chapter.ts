import PQueue from 'p-queue';
import pRetry from 'p-retry';

import { normalizeStoragePrefix } from '../../core/key-layout.ts';
import type { PromoteFileMapping } from '../../core/manifest.ts';
import { isSignalAborted, normalizeThrownError } from '../../core/upload-utils.ts';
import type { ObjectStoragePort } from '../storage-port.ts';
import { isSafeFileName, reconcileDirectoryObjects } from './reconcile.ts';
import type { ExpectedStorageFile, PromoteChapterInput, PromoteChapterResult } from './types.ts';
import { UPLOAD_ORCHESTRATOR_ERROR_CODES, UploadOrchestratorError } from './types.ts';

export interface PromoteRuntimeConfig {
  promoteConcurrency: number;
  copyRetries: number;
  copyRetryMinTimeoutMs: number;
  copyRetryMaxTimeoutMs: number;
}

const createAbortError = (reason: unknown): unknown =>
  reason !== undefined ? reason : new DOMException('转正操作已取消', 'AbortError');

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

export const promoteChapterObjects = async (
  storage: ObjectStoragePort,
  config: PromoteRuntimeConfig,
  input: PromoteChapterInput,
): Promise<PromoteChapterResult> => {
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

  const queue = new PQueue({ concurrency: config.promoteConcurrency });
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
              throw normalizeThrownError(rawError, '对象存储复制失败');
            }
          },
          {
            retries: config.copyRetries,
            minTimeout: config.copyRetryMinTimeoutMs,
            maxTimeout: config.copyRetryMaxTimeoutMs,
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
