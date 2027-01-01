import PQueue from 'p-queue';

import type { AppErrorCode, ChapterUploadFile } from '@moelian/contracts/common';

import { resolveStorageContentType } from '../../core/mime.ts';
import { extractErrorCode, isSignalAborted } from '../../core/upload-utils.ts';
import type { UploadWorkerPool } from '../media/worker-pool.ts';
import { createAbortError } from '../shared/abort.ts';
import { UploadEngineLocalError } from '../shared/errors.ts';
import type {
  CommitChapterUploadInput,
  InitChapterUploadInput,
  PutObjectInput,
  TransportRetrier,
  UploadTransport,
} from '../transport/transport.ts';
import type { UnitCompletedEvent } from '../types.ts';
import type { MutableJobState, MutableUnitState } from './engine-state.ts';
import { isUnitCompleted } from './engine-state.ts';
import { prepareUnitBlobs } from './unit-prepare.ts';

const COS_UPLOAD_CONCURRENCY = 3;
const UPLOAD_STATE_CONFLICT_CODE: AppErrorCode = 'UPLOAD_STATE_CONFLICT';

export interface UnitUploadDeps {
  transport: UploadTransport;
  putObject: (input: PutObjectInput) => Promise<void>;
  retryTransportCall: TransportRetrier;
  ensureWorkerPool: () => UploadWorkerPool;
  workerConcurrency: number;
  signatureRefreshIntervalMs: number;
  monotonicNow: () => number;
  emitState: () => void;
  onUnitCompleted?: (event: UnitCompletedEvent) => void;
}

class PendingSessionExpiredError extends Error {
  constructor(cause: unknown) {
    super('上传会话已过期', { cause });
    this.name = 'PendingSessionExpiredError';
  }
}

const markFileUploaded = (unit: MutableUnitState, storageName: string): void => {
  unit.uploadedFileNames.add(storageName);
  unit.inFlightBytes.delete(storageName);
  unit.blobs.delete(storageName);
};

const getPendingFiles = (unit: MutableUnitState): Array<ChapterUploadFile> =>
  unit.files.filter((file) => !unit.uploadedFileNames.has(file.storageName));

const hasAllPendingBlobs = (unit: MutableUnitState): boolean =>
  unit.files.length > 0 && getPendingFiles(unit).every((file) => unit.blobs.has(file.storageName));

const resetUnitUploadSession = (unit: MutableUnitState): void => {
  unit.resourceId = null;
  unit.originalProductId = null;
  unit.uploadedFileNames.clear();
  unit.inFlightBytes.clear();
  unit.blobs.clear();
  unit.files = [];
};

const buildInitInput = (job: MutableJobState, unit: MutableUnitState): InitChapterUploadInput =>
  job.replaceChapterId !== null
    ? {
        workId: job.workId,
        targetChapterId: job.replaceChapterId,
        files: unit.files,
      }
    : {
        workId: job.workId,
        title: unit.title,
        files: unit.files,
      };

const uploadUnitFilesOnce = async (
  deps: UnitUploadDeps,
  job: MutableJobState,
  unit: MutableUnitState,
  signal: AbortSignal,
): Promise<void> => {
  const urlMap = new Map<string, string>();
  let signedAt = deps.monotonicNow();

  if (unit.resourceId === null) {
    if (!hasAllPendingBlobs(unit)) {
      await prepareUnitBlobs(deps, unit, signal);
    }
    unit.status = 'uploading';
    deps.emitState();

    const initialized = await deps.retryTransportCall(
      () => deps.transport.initChapterUpload(buildInitInput(job, unit), signal),
      signal,
    );
    unit.resourceId = initialized.resourceId;
    unit.originalProductId = initialized.originalProductId;
    signedAt = deps.monotonicNow();
    for (const slot of initialized.files) {
      urlMap.set(slot.storageName, slot.url);
    }
    deps.emitState();
  } else {
    const remainingFiles = getPendingFiles(unit);
    if (remainingFiles.length === 0) {
      return;
    }
    if (!hasAllPendingBlobs(unit)) {
      throw new PendingSessionExpiredError(new Error('内存缓存缺失，需重新预处理'));
    }

    unit.status = 'uploading';
    deps.emitState();

    const existingResourceId = unit.resourceId;
    try {
      const presigned = await deps.retryTransportCall(
        () =>
          deps.transport.presignChapterUpload(
            {
              workId: job.workId,
              resourceId: existingResourceId,
              storageNames: remainingFiles.map((file) => file.storageName),
            },
            signal,
          ),
        signal,
      );
      signedAt = deps.monotonicNow();
      for (const slot of presigned.files) {
        urlMap.set(slot.storageName, slot.url);
      }
    } catch (error: unknown) {
      if (extractErrorCode(error) === UPLOAD_STATE_CONFLICT_CODE) {
        throw new PendingSessionExpiredError(error);
      }
      throw error;
    }
  }

  const pendingFiles = getPendingFiles(unit);
  if (pendingFiles.length === 0) {
    return;
  }

  const resourceId = unit.resourceId;
  const unitPutController = new AbortController();
  const onParentAbort = (): void => {
    unitPutController.abort(signal.reason);
  };
  signal.addEventListener('abort', onParentAbort, { once: true });

  // 章级 single-flight 续签合并，防止 3 路并发同时命中 60s 阈值触发续签风暴。
  let refreshInFlight: Promise<void> | null = null;

  const refreshUrlsSingleFlight = (): Promise<void> => {
    if (refreshInFlight !== null) {
      return refreshInFlight;
    }
    refreshInFlight = (async () => {
      const storageNames = getPendingFiles(unit).map((file) => file.storageName);
      if (storageNames.length === 0) {
        return;
      }
      try {
        const refreshed = await deps.transport.presignChapterUpload(
          {
            workId: job.workId,
            resourceId,
            storageNames,
          },
          unitPutController.signal,
        );
        signedAt = deps.monotonicNow();
        for (const slot of refreshed.files) {
          urlMap.set(slot.storageName, slot.url);
        }
      } catch (error: unknown) {
        if (extractErrorCode(error) === UPLOAD_STATE_CONFLICT_CODE) {
          throw new PendingSessionExpiredError(error);
        }
        throw error;
      }
    })().finally(() => {
      refreshInFlight = null;
    });
    return refreshInFlight;
  };

  const putQueue = new PQueue({ concurrency: COS_UPLOAD_CONCURRENCY });
  const failureBox: { error?: { value: unknown } } = {};

  const putTasks = pendingFiles.map((file) =>
    putQueue.add(async () => {
      if (isSignalAborted(unitPutController.signal)) {
        return;
      }
      try {
        const blob = unit.blobs.get(file.storageName);
        if (blob === undefined) {
          throw new UploadEngineLocalError('待上传文件缓冲缺失，请重新选择文件上传');
        }

        await deps.retryTransportCall(async (attemptNumber) => {
          if (isSignalAborted(unitPutController.signal)) {
            throw createAbortError(unitPutController.signal);
          }
          if (unit.uploadedFileNames.has(file.storageName)) {
            return;
          }
          if (
            attemptNumber > 1 ||
            deps.monotonicNow() - signedAt >= deps.signatureRefreshIntervalMs
          ) {
            await refreshUrlsSingleFlight();
          }
          if (unit.uploadedFileNames.has(file.storageName)) {
            return;
          }

          let uploadUrl = urlMap.get(file.storageName);
          if (uploadUrl === undefined) {
            await refreshUrlsSingleFlight();
            if (unit.uploadedFileNames.has(file.storageName)) {
              return;
            }
            uploadUrl = urlMap.get(file.storageName);
            if (uploadUrl === undefined) {
              throw new Error(`文件 ${file.storageName} 缺少有效预签名上传地址`);
            }
          }

          await deps.putObject({
            url: uploadUrl,
            blob,
            contentType: resolveStorageContentType(file.storageName),
            signal: unitPutController.signal,
            onProgress: ({ loaded }) => {
              unit.inFlightBytes.set(file.storageName, Math.min(loaded, file.size));
              deps.emitState();
            },
          });
        }, unitPutController.signal);

        if (isSignalAborted(unitPutController.signal)) {
          return;
        }
        markFileUploaded(unit, file.storageName);
        deps.emitState();
      } catch (error: unknown) {
        if (!isSignalAborted(unitPutController.signal)) {
          failureBox.error ??= { value: error };
          unitPutController.abort(error);
        }
      }
    }),
  );

  try {
    await Promise.all(putTasks);
  } finally {
    signal.removeEventListener('abort', onParentAbort);
  }

  if (isSignalAborted(signal)) {
    throw createAbortError(signal);
  }
  if (failureBox.error !== undefined) {
    throw failureBox.error.value;
  }
};

const commitUnit = async (
  deps: UnitUploadDeps,
  job: MutableJobState,
  unit: MutableUnitState,
  signal: AbortSignal,
): Promise<void> => {
  const resourceId = unit.resourceId;
  if (resourceId === null) {
    throw new UploadEngineLocalError('上传会话标识缺失，无法提交章节入库');
  }

  unit.status = 'committing';
  deps.emitState();

  const hasFailedOtherUnit = job.units.some(
    (other) => other !== unit && (other.status === 'failed' || other.status === 'cancelled'),
  );
  const remainingToCommit = job.units.filter(
    (other) => other !== unit && other.status !== 'completed',
  ).length;
  const shouldPublishWork = job.publishWork && !hasFailedOtherUnit && remainingToCommit === 0;

  // 单章替换省略 title，保留服务端目标章节最新标题防止覆盖并发改名。
  const commitInput: CommitChapterUploadInput =
    job.replaceChapterId !== null
      ? {
          workId: job.workId,
          resourceId,
          targetChapterId: job.replaceChapterId,
          originalProductId: unit.originalProductId,
          files: unit.files,
          autoPublish: job.autoPublish,
          publishWork: shouldPublishWork,
        }
      : {
          workId: job.workId,
          resourceId,
          title: unit.title,
          files: unit.files,
          autoPublish: job.autoPublish,
          publishWork: shouldPublishWork,
        };

  const committed = await deps.retryTransportCall(
    () => deps.transport.commitChapterUpload(commitInput, signal),
    signal,
  );

  unit.chapterId = committed.chapterId;
  unit.pageCount = committed.pageCount;
  unit.wordCount = committed.wordCount;
  unit.published = committed.published;
  unit.status = 'completed';
  unit.blobs.clear();
  unit.sourceReader = undefined;
  deps.emitState();

  deps.onUnitCompleted?.({
    jobId: job.jobId,
    unitClientId: unit.unitClientId,
    resourceId,
    workId: job.workId,
    chapterId: committed.chapterId,
    title: committed.title,
    contentType: unit.contentType,
    pageCount: committed.pageCount,
    wordCount: committed.wordCount,
    published: committed.published,
    workPublished: committed.workPublished,
  });
};

export const runChapterUploadUnit = async (
  deps: UnitUploadDeps,
  job: MutableJobState,
  unit: MutableUnitState,
  signal: AbortSignal,
): Promise<void> => {
  if (isUnitCompleted(unit)) {
    return;
  }

  try {
    await uploadUnitFilesOnce(deps, job, unit, signal);
  } catch (error: unknown) {
    if (error instanceof PendingSessionExpiredError && unit.sourceReader !== undefined) {
      resetUnitUploadSession(unit);
      await uploadUnitFilesOnce(deps, job, unit, signal);
    } else if (error instanceof PendingSessionExpiredError) {
      throw error.cause instanceof Error ? error.cause : error;
    } else {
      throw error;
    }
  }

  await commitUnit(deps, job, unit, signal);
};
