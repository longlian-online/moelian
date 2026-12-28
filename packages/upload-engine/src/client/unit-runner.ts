import PQueue from 'p-queue';
import pRetry from 'p-retry';

import {
  ContentType,
  NOVEL_INDEX_FILENAME,
  UPLOAD_LIMITS,
  validateChapterUploadManifest,
} from '@moelian/contracts/common';
import type { ChapterUploadFile } from '@moelian/contracts/common';

import { extractFileExtension, formatMangaPageName, isAllowedMangaExt } from '../core/index.ts';
import { NOVEL_INDEX_CONTENT_TYPE, resolveStorageContentType } from '../core/mime.ts';
import { isUnitCompleted, toBlobFromBytes } from './engine-state.ts';
import type { MutableJobState, MutableUnitState } from './engine-state.ts';
import {
  extractTransportErrorCode,
  isNonRetryableTransportError,
  normalizeTransportError,
  UploadEngineLocalError,
} from './transport.ts';
import type {
  CommitChapterUploadInput,
  InitChapterUploadInput,
  PresignChapterUploadOutput,
  PutObjectInput,
} from './transport.ts';
import type { UnitCompletedEvent, UploadEngineDeps } from './types.ts';
import { isNovelSourceExt } from './vfs.ts';
import type { UploadWorkerPool } from './worker-pool.ts';
import type { ProcessImageResult, ProcessNovelRequest } from './worker-types.ts';
import { createAbortError } from './xhr-put.ts';

interface DirectTransfer extends Pick<
  UnitRunnerDeps,
  'now' | 'signatureRefreshIntervalMs' | 'retryTransportCall' | 'putObject' | 'emitState'
> {
  presign: (names: Array<string>, signal: AbortSignal) => Promise<PresignChapterUploadOutput>;
  contentType?: (name: string) => string;
}
const COS_UPLOAD_CONCURRENCY = 3;
const DEFAULT_PUT_RETRIES = 2;
const RETRY_BACKOFF_FACTOR = 2;
const UPLOAD_STATE_CONFLICT_CODE = 'UPLOAD_STATE_CONFLICT';

export type TransportRetrier = <TResult>(
  fn: (attemptNumber: number) => Promise<TResult>,
  signal: AbortSignal,
) => Promise<TResult>;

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
          throw normalizeTransportError(rawError);
        }
      },
      {
        retries: DEFAULT_PUT_RETRIES,
        factor: RETRY_BACKOFF_FACTOR,
        randomize: true,
        minTimeout: retryMinTimeoutMs,
        signal,
        shouldRetry: ({ error }) => !isNonRetryableTransportError(error, signal, isFatalAuthError),
      },
    );
};

export interface UnitRunnerDeps {
  transport: UploadEngineDeps['transport'];
  putObject: (input: PutObjectInput) => Promise<void>;
  retryTransportCall: TransportRetrier;
  ensureWorkerPool: () => UploadWorkerPool;
  workerConcurrency: number;
  signatureRefreshIntervalMs: number;
  now: () => number;
  emitState: () => void;
  onUnitCompleted?: (event: UnitCompletedEvent) => void;
}

class PendingSessionExpiredError extends Error {
  constructor(cause: unknown) {
    super('上传会话已过期', { cause });
    this.name = 'PendingSessionExpiredError';
  }
}

const isSignalAborted = (signal: AbortSignal): boolean => signal.aborted;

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

const prepareNovelFiles = async (pool: UploadWorkerPool, request: ProcessNovelRequest) => {
  const parsed = await pool.processNovelDocument(request);
  return [
    {
      storageName: NOVEL_INDEX_FILENAME,
      bytes: parsed.indexJsonBytes,
      mimeType: NOVEL_INDEX_CONTENT_TYPE,
    },
    ...parsed.images,
  ];
};

const prepareUnitBlobs = async (
  deps: UnitRunnerDeps,
  unit: MutableUnitState,
  signal: AbortSignal,
): Promise<void> => {
  const reader = unit.sourceReader;
  if (reader === undefined) {
    throw new UploadEngineLocalError('缺少原始文件来源，请重新选择文件上传');
  }

  unit.status = 'preparing';
  deps.emitState();

  const pool = deps.ensureWorkerPool();
  const manifestFiles: Array<ChapterUploadFile> = [];
  const stagedBlobs = new Map<string, Blob>();
  const contentSession = await reader.open(signal);

  try {
    try {
      if (isSignalAborted(signal)) {
        throw createAbortError(signal);
      }

      if (unit.contentType === ContentType.Manga) {
        const sourceEntries = contentSession.entries;
        const processedByIndex: Array<ProcessImageResult | undefined> = Array.from({
          length: sourceEntries.length,
        });
        const processQueue = new PQueue({ concurrency: deps.workerConcurrency });
        const processTasks = sourceEntries.map((entry, idx) =>
          processQueue.add(async () => {
            if (isSignalAborted(signal)) {
              return;
            }
            const rawBytes = await entry.readBytes(signal);
            if (isSignalAborted(signal)) {
              return;
            }
            processedByIndex[idx] = await pool.processImage({
              bytes: rawBytes,
              fileName: entry.name,
              scope: 'manga',
              profile: 'mangaPage',
              allowSlicing: true,
              maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
            });
          }),
        );
        await Promise.all(processTasks);
        if (isSignalAborted(signal)) {
          throw createAbortError(signal);
        }

        let pageIndex = 0;
        for (let idx = 0; idx < sourceEntries.length; idx += 1) {
          const processed = processedByIndex[idx];
          if (!processed) {
            continue;
          }
          for (const slice of processed.slices) {
            if (!isAllowedMangaExt(slice.ext)) {
              throw new UploadEngineLocalError(
                `图片「${sourceEntries[idx]?.name ?? ''}」转码输出格式异常`,
              );
            }
            const storageName = formatMangaPageName(pageIndex, slice.ext);
            stagedBlobs.set(storageName, toBlobFromBytes(slice.bytes, slice.mimeType));
            manifestFiles.push({
              storageName,
              size: slice.bytes.byteLength,
              ...(slice.width > 0 && slice.height > 0
                ? { width: slice.width, height: slice.height }
                : {}),
            });
            pageIndex += 1;
          }
        }
      } else {
        const entry = contentSession.entries[0];
        if (!entry) {
          throw new UploadEngineLocalError(`小说章节 ${unit.title} 缺少源文档`);
        }
        const ext = extractFileExtension(entry.name);
        if (!isNovelSourceExt(ext) || ('submit' in deps.transport && ext === 'epub')) {
          throw new UploadEngineLocalError(`不支持的小说源文件格式：${entry.name}`);
        }
        const rawBytes = await entry.readBytes(signal);
        const files = await prepareNovelFiles(pool, {
          submission: 'submit' in deps.transport,
          format: ext,
          bytes: rawBytes,
          fileName: entry.name,
        });
        for (const { storageName, bytes, mimeType } of files) {
          stagedBlobs.set(storageName, toBlobFromBytes(bytes, mimeType));
          manifestFiles.push({ storageName, size: bytes.byteLength });
        }
      }
    } finally {
      await contentSession.close();
    }

    const validation = validateChapterUploadManifest(unit.contentType, manifestFiles);
    if (!validation.valid) {
      throw new UploadEngineLocalError(validation.issues[0]?.message ?? '章节文件清单校验未通过');
    }

    unit.files = manifestFiles;
    unit.totalBytes = unit.files.reduce((sum, file) => sum + file.size, 0);
    unit.blobs.clear();
    for (const [storageName, blob] of stagedBlobs) {
      unit.blobs.set(storageName, blob);
    }
    deps.emitState();
  } catch (error: unknown) {
    stagedBlobs.clear();
    unit.blobs.clear();
    throw error;
  }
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

interface ChapterTransfer<T> extends Omit<DirectTransfer, 'presign'> {
  init: () => Promise<PresignChapterUploadOutput & { originalProductId?: number | null }>;
  presign: (
    id: number,
    names: Array<string>,
    signal: AbortSignal,
  ) => Promise<PresignChapterUploadOutput>;
  commit: (id: number) => Promise<T>;
}

// 业务适配器只决定请求内容，初始化、恢复、文件传输和提交共享相同的状态与重试策略。
const runChapterTransfer = async <T>(
  deps: ChapterTransfer<T>,
  unit: MutableUnitState,
  signal: AbortSignal,
): Promise<T> => {
  signal.throwIfAborted();
  const remaining = getPendingFiles(unit);
  if (remaining.length && !hasAllPendingBlobs(unit))
    throw new PendingSessionExpiredError(new Error('内存缓存缺失，需重新预处理'));
  unit.status = 'uploading';
  deps.emitState();
  let slots: PresignChapterUploadOutput['files'] = [];
  if (unit.resourceId === null) {
    const init = await deps.retryTransportCall(deps.init, signal);
    unit.resourceId = init.resourceId;
    unit.originalProductId = init.originalProductId ?? null;
    slots = init.files;
    deps.emitState();
  } else if (remaining.length) {
    const id = unit.resourceId;
    const names = remaining.map((file) => file.storageName);
    try {
      slots = (await deps.retryTransportCall(() => deps.presign(id, names, signal), signal)).files;
    } catch (error) {
      if (extractTransportErrorCode(error) === UPLOAD_STATE_CONFLICT_CODE)
        throw new PendingSessionExpiredError(error);
      throw error;
    }
  }
  const id = unit.resourceId;
  await transferFiles(
    { ...deps, presign: (names, abort) => deps.presign(id, names, abort) },
    unit,
    new Map(slots.map((slot) => [slot.storageName, slot.url])),
    deps.now(),
    signal,
  );
  signal.throwIfAborted();
  unit.status = 'committing';
  deps.emitState();
  return deps.retryTransportCall(() => deps.commit(id), signal);
};

// 管理端和读者投稿共用 PUT 队列。业务适配器只负责提供本次上传可用的签名。
const transferFiles = async (
  deps: DirectTransfer,
  unit: MutableUnitState,
  urlMap: Map<string, string>,
  initialSignedAt: number,
  signal: AbortSignal,
) => {
  if (signal.aborted) throw createAbortError(signal);
  let signedAt = initialSignedAt;
  const pendingFiles = getPendingFiles(unit);
  if (pendingFiles.length === 0) {
    return;
  }

  const unitPutController = new AbortController();
  const onParentAbort = (): void => {
    unitPutController.abort(signal.reason);
  };
  signal.addEventListener('abort', onParentAbort, { once: true });

  // 章级 single-flight 续签合并，防止 3 路并发同时命中 60s 阈值产生续签风暴。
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
        const refreshed = await deps.presign(storageNames, unitPutController.signal);
        signedAt = deps.now();
        for (const slot of refreshed.files) {
          urlMap.set(slot.storageName, slot.url);
        }
      } catch (error: unknown) {
        if (extractTransportErrorCode(error) === UPLOAD_STATE_CONFLICT_CODE) {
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
          if (attemptNumber > 1 || deps.now() - signedAt >= deps.signatureRefreshIntervalMs) {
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
            contentType: (deps.contentType ?? resolveStorageContentType)(file.storageName),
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

const buildCommitInput = (
  job: MutableJobState,
  unit: MutableUnitState,
  resourceId: number,
): CommitChapterUploadInput => {
  const hasFailedOtherUnit = job.units.some(
    (other) => other !== unit && (other.status === 'failed' || other.status === 'cancelled'),
  );
  const remainingToCommit = job.units.filter(
    (other) => other !== unit && other.status !== 'completed',
  ).length;
  const shouldPublishWork = job.publishWork && !hasFailedOtherUnit && remainingToCommit === 0;

  // 单章替换省略 title，保留服务端目标章节最新标题防止覆盖并发改名。
  return {
    workId: job.workId,
    resourceId,
    files: unit.files,
    autoPublish: job.autoPublish,
    publishWork: shouldPublishWork,
    ...(job.replaceChapterId === null
      ? { title: unit.title }
      : { targetChapterId: job.replaceChapterId, originalProductId: unit.originalProductId }),
  };
};

const uploadUnitFilesOnce = async (
  deps: UnitRunnerDeps,
  job: MutableJobState,
  unit: MutableUnitState,
  signal: AbortSignal,
) => {
  if (unit.resourceId === null && !hasAllPendingBlobs(unit))
    await prepareUnitBlobs(deps, unit, signal);
  const { transport } = deps;
  const committed = await runChapterTransfer(
    {
      ...deps,
      init: () => transport.initChapterUpload(buildInitInput(job, unit), signal),
      presign: (resourceId, storageNames, abort) =>
        transport.presignChapterUpload({ workId: job.workId, resourceId, storageNames }, abort),
      commit: (id) => transport.commitChapterUpload(buildCommitInput(job, unit, id), signal),
    },
    unit,
    signal,
  );
  const resourceId = unit.resourceId;
  if (resourceId === null) throw new UploadEngineLocalError('上传会话标识缺失');
  unit.status = 'completed';
  unit.blobs.clear();
  unit.sourceReader = undefined;
  unit.chapterId = committed.chapterId;
  unit.pageCount = committed.pageCount;
  unit.wordCount = committed.wordCount;
  unit.published = committed.published;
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
  deps: UnitRunnerDeps,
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
};
