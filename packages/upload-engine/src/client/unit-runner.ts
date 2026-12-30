/**
 * 单个章节上传单元（Unit）的完整状态机执行器与传输重试封装。
 * 串联 Worker 预处理、三段式 init/presign/commit、3 路并发直传、章级 single-flight 续签与过期自愈重建。
 */

import PQueue from 'p-queue';
import pRetry from 'p-retry';

import {
  ContentType,
  NOVEL_INDEX_FILENAME,
  NOVEL_SOURCE_EXTS,
  UPLOAD_LIMITS,
  validateChapterUploadManifest,
} from '@moelian/contracts/common';
import type { ChapterUploadFile, NovelSourceExt } from '@moelian/contracts/common';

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
  PutObjectInput,
  UploadTransport,
} from './transport.ts';
import type { UnitCompletedEvent } from './types.ts';
import type { UploadWorkerPool } from './worker-pool.ts';
import type { ProcessImageResult } from './worker-types.ts';
import { createAbortError } from './xhr-put.ts';

const NOVEL_SOURCE_EXT_SET: ReadonlySet<string> = new Set(NOVEL_SOURCE_EXTS);
/** 类型守卫：判断扩展名为受支持的小说源文档（.txt / .docx）。 */
const isNovelSourceExt = (ext: string): ext is NovelSourceExt => NOVEL_SOURCE_EXT_SET.has(ext);

const COS_UPLOAD_CONCURRENCY = 3;
const DEFAULT_PUT_RETRIES = 2;
const RETRY_BACKOFF_FACTOR = 2;
const UPLOAD_STATE_CONFLICT_CODE = 'UPLOAD_STATE_CONFLICT';

export type TransportRetrier = <TResult>(
  fn: (attemptNumber: number) => Promise<TResult>,
  signal: AbortSignal,
) => Promise<TResult>;

/**
 * 创建带随机指数退避的传输调用重试器（默认最多重试 2 次）。
 * 自动归一化非 Error 拒绝，并在命中中止、本地错误、致命鉴权或不可重试领域码时立刻止损。
 */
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
  transport: UploadTransport;
  putObject: (input: PutObjectInput) => Promise<void>;
  retryTransportCall: TransportRetrier;
  ensureWorkerPool: () => UploadWorkerPool;
  workerConcurrency: number;
  signatureRefreshIntervalMs: number;
  now: () => number;
  emitState: () => void;
  onUnitCompleted?: (event: UnitCompletedEvent) => void;
}

/** 内部信号异常：标识后端上传会话失效或本地暂存缺失，触发单章清理重建重试。 */
class PendingSessionExpiredError extends Error {
  constructor(cause: unknown) {
    super('上传会话已过期', { cause });
    this.name = 'PendingSessionExpiredError';
  }
}

/** 读取 AbortSignal 取消状态，避免跨 await 控制流误收窄。 */
const isSignalAborted = (signal: AbortSignal): boolean => signal.aborted;

/** 标记单个存储文件已上传完成并立刻释放对应内存 Blob 缓冲。 */
const markFileUploaded = (unit: MutableUnitState, storageName: string): void => {
  unit.uploadedFileNames.add(storageName);
  unit.inFlightBytes.delete(storageName);
  unit.blobs.delete(storageName);
};

/** 筛选当前章节单元中尚未完成 PUT 上传的剩余文件清单。 */
const getPendingFiles = (unit: MutableUnitState): Array<ChapterUploadFile> =>
  unit.files.filter((file) => !unit.uploadedFileNames.has(file.storageName));

/** 检查当前章节全部待传文件是否均已在内存持有有效 Blob 缓冲。 */
const hasAllPendingBlobs = (unit: MutableUnitState): boolean =>
  unit.files.length > 0 && getPendingFiles(unit).every((file) => unit.blobs.has(file.storageName));

/** 清空失效上传会话的 resourceId、已传记录与内存 Blob，以便整章重新预处理并初始化。 */
const resetUnitUploadSession = (unit: MutableUnitState): void => {
  unit.resourceId = null;
  unit.originalProductId = null;
  unit.uploadedFileNames.clear();
  unit.inFlightBytes.clear();
  unit.blobs.clear();
  unit.files = [];
};

/**
 * 打开章节惰性内容会话并通过 Worker 池生成标准化上传清单与内存 Blob 缓冲。
 * 漫画并发转码/切片并按 000001.webp 编号，小说解析产出 index.json 与去重插图，结束后统一校验清单。
 */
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
        if (!isNovelSourceExt(ext)) {
          throw new UploadEngineLocalError(`不支持的小说源文件格式：${entry.name}`);
        }
        const rawBytes = await entry.readBytes(signal);
        const parsed = await pool.processNovelDocument({
          format: ext,
          bytes: rawBytes,
          fileName: entry.name,
        });

        stagedBlobs.set(
          NOVEL_INDEX_FILENAME,
          toBlobFromBytes(parsed.indexJsonBytes, NOVEL_INDEX_CONTENT_TYPE),
        );
        manifestFiles.push({
          storageName: NOVEL_INDEX_FILENAME,
          size: parsed.indexJsonBytes.byteLength,
        });

        for (const image of parsed.images) {
          stagedBlobs.set(image.storageName, toBlobFromBytes(image.bytes, image.mimeType));
          manifestFiles.push({
            storageName: image.storageName,
            size: image.bytes.byteLength,
          });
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
    unit.totalBytes = validation.totalBytes;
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

/** 按新增章节或单章替换模式拼装 initChapterUpload 请求载荷。 */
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

/**
 * 执行单轮章节上传：新会话先预处理并 init，断点恢复会话向后端 presign 续签剩余文件。
 * 随后以 3 路并发直传全部待传对象，内置章级 single-flight 签名续签合并与单文件上传完即释放内存。
 */
const uploadUnitFilesOnce = async (
  deps: UnitRunnerDeps,
  job: MutableJobState,
  unit: MutableUnitState,
  signal: AbortSignal,
): Promise<void> => {
  const urlMap = new Map<string, string>();
  let signedAt = deps.now();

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
    signedAt = deps.now();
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
      signedAt = deps.now();
      for (const slot of presigned.files) {
        urlMap.set(slot.storageName, slot.url);
      }
    } catch (error: unknown) {
      if (extractTransportErrorCode(error) === UPLOAD_STATE_CONFLICT_CODE) {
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
        const refreshed = await deps.transport.presignChapterUpload(
          {
            workId: job.workId,
            resourceId,
            storageNames,
          },
          unitPutController.signal,
        );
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

/**
 * 全部对象落盘后向后端提交章节入库，仅在整批最后一话且无失败项时顺带传递 publishWork。
 * 提交成功后释放章节内存缓冲与源读取器，并触发外部 onUnitCompleted 回调。
 */
const commitUnit = async (
  deps: UnitRunnerDeps,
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

/**
 * 单章上传总入口：串行编排「文件预处理 + 直传」与「原子提交入库」。
 * 当续签命中后端会话过期或本地缓冲丢失且仍持有源读取器时，自动重置会话并重试一次。
 */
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

  await commitUnit(deps, job, unit, signal);
};
