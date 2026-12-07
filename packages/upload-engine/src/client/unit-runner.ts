import PQueue from 'p-queue';
import pRetry from 'p-retry';

import { ContentType, NOVEL_INDEX_FILENAME, UPLOAD_LIMITS } from '@moelian/contracts/common';
import type { StagingFileEntry } from '@moelian/contracts/common';

import {
  detectSuspiciousTailPage,
  extractFileExtension,
  formatMangaPageName,
  validateStagingManifest,
} from '../core/index.ts';
import { NOVEL_INDEX_CONTENT_TYPE, resolveStorageContentType } from '../core/mime.ts';
import { isUnitCompleted, toBlobFromBytes } from './engine-state.ts';
import type { MutableJobState, MutableUnitState } from './engine-state.ts';
import type { UploadOpfsStore } from './opfs-store.ts';
import {
  isNonRetryableTransportError,
  normalizeTransportError,
  UploadEngineLocalError,
} from './transport.ts';
import type {
  CreateStagingUnitInput,
  PromoteStagingUnitInput,
  PutObjectInput,
  StagingUnitTransportStatus,
  StagingUnitUploadFileSlot,
  UploadTransport,
} from './transport.ts';
import type { UnitPromotedEvent, UnitSealedEvent } from './types.ts';
import { isNovelSourceExt } from './vfs.ts';
import type { UploadWorkerPool } from './worker-pool.ts';
import type { ProcessImageResult } from './worker-types.ts';
import { createAbortError } from './xhr-put.ts';

const COS_UPLOAD_CONCURRENCY = 3;
const DEFAULT_PUT_RETRIES = 2;
const RETRY_BACKOFF_FACTOR = 2;

export type TransportRetrier = <TResult>(
  fn: (attemptNumber: number) => Promise<TResult>,
  signal: AbortSignal,
) => Promise<TResult>;

export const createTransportRetrier = (options: {
  readonly retryMinTimeoutMs: number;
  readonly isFatalAuthError?: (error: unknown) => boolean;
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
  readonly transport: UploadTransport;
  readonly putObject: (input: PutObjectInput) => Promise<void>;
  readonly retryTransportCall: TransportRetrier;
  readonly opfsStore: UploadOpfsStore;
  readonly ensureWorkerPool: () => UploadWorkerPool;
  readonly workerConcurrency: number;
  readonly signatureRefreshIntervalMs: number;
  readonly now: () => number;
  readonly commitUnitState: (
    job: MutableJobState,
    options?: { readonly persist?: boolean },
  ) => Promise<void>;
  readonly onUnitSealed?: (event: UnitSealedEvent) => void;
  readonly onUnitPromoted?: (event: UnitPromotedEvent) => void;
}

const isSignalAborted = (signal: AbortSignal): boolean => signal.aborted;
const isUnitSealed = (unit: MutableUnitState): boolean => unit.sealed;

const createExpiredStagingError = (): UploadEngineLocalError =>
  new UploadEngineLocalError('暂存上传已过期或已取消，请重新选择文件上传', {
    code: 'STAGING_UNIT_EXPIRED',
  });

const markFileUploaded = (unit: MutableUnitState, storageName: string): void => {
  unit.uploadedFileNames.add(storageName);
  unit.inFlightBytes.delete(storageName);
};

const stageUnitToOpfs = async (
  deps: UnitRunnerDeps,
  job: MutableJobState,
  unit: MutableUnitState,
  signal: AbortSignal,
): Promise<void> => {
  const reader = unit.sourceReader;
  if (reader === undefined) {
    unit.needsReselect = true;
    throw new UploadEngineLocalError('缺少原始文件来源且本地断点已失效，请重新选择文件');
  }

  unit.status = 'preparing';
  await deps.commitUnitState(job, { persist: false });

  const pool = deps.ensureWorkerPool();
  const manifestFiles: Array<StagingFileEntry> = [];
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
              encodeWebp: true,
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
          const entry = sourceEntries[idx];
          const processed = processedByIndex[idx];
          if (!entry || !processed) {
            continue;
          }
          const tailResult = detectSuspiciousTailPage(entry.name, {
            totalPages: sourceEntries.length,
          });
          for (const slice of processed.slices) {
            const storageName = formatMangaPageName(pageIndex, slice.ext);
            const blob = toBlobFromBytes(slice.bytes, slice.mimeType);
            // oxlint-disable-next-line eslint/no-await-in-loop -- 顺序写入 OPFS 切片避免同时持有大量转码缓冲
            await deps.opfsStore.writeFile(job.namespace, unit.unitClientId, storageName, blob);
            const manifestEntry: {
              fileId: string;
              storageName: string;
              originalName: string;
              size: number;
              width?: number;
              height?: number;
              kept: boolean;
              flaggedReason?: string;
            } = {
              fileId: `file_${pageIndex + 1}`,
              storageName,
              originalName: entry.name,
              size: slice.bytes.byteLength,
              kept: true,
            };
            if (slice.width > 0) {
              manifestEntry.width = slice.width;
            }
            if (slice.height > 0) {
              manifestEntry.height = slice.height;
            }
            if (tailResult.flaggedReason !== undefined) {
              manifestEntry.flaggedReason = tailResult.flaggedReason;
            }
            manifestFiles.push(manifestEntry);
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

        await deps.opfsStore.writeFile(
          job.namespace,
          unit.unitClientId,
          NOVEL_INDEX_FILENAME,
          toBlobFromBytes(parsed.indexJsonBytes, NOVEL_INDEX_CONTENT_TYPE),
        );
        manifestFiles.push({
          fileId: 'novel_index',
          storageName: NOVEL_INDEX_FILENAME,
          originalName: NOVEL_INDEX_FILENAME,
          size: parsed.indexJsonBytes.byteLength,
          kept: true,
        });

        for (let idx = 0; idx < parsed.images.length; idx += 1) {
          const image = parsed.images[idx];
          if (!image) {
            continue;
          }
          // oxlint-disable-next-line eslint/no-await-in-loop -- 按插图序号顺序落盘至 OPFS
          await deps.opfsStore.writeFile(
            job.namespace,
            unit.unitClientId,
            image.storageName,
            toBlobFromBytes(image.bytes, image.mimeType),
          );
          manifestFiles.push({
            fileId: `novel_img_${idx + 1}`,
            storageName: image.storageName,
            originalName: image.originalName,
            size: image.bytes.byteLength,
            kept: true,
          });
        }
      }
    } finally {
      await contentSession.close();
    }

    const validation = validateStagingManifest(unit.contentType, manifestFiles, {
      requireKept: true,
    });
    if (!validation.valid) {
      throw new UploadEngineLocalError(validation.issues[0]?.message ?? '暂存文件清单校验未通过');
    }

    unit.files = manifestFiles;
    unit.totalBytes = validation.totalBytes;
    unit.flaggedTailPageCount = manifestFiles.filter(
      (file) => file.flaggedReason !== undefined,
    ).length;
    unit.opfsStaged = true;
    await deps.commitUnitState(job, { persist: true });
    unit.sourceReader = undefined;
  } catch (error: unknown) {
    unit.opfsStaged = false;
    await deps.opfsStore.deleteUnit(job.namespace, unit.unitClientId).catch(() => undefined);
    throw error;
  }
};

const buildCreateStagingUnitInput = (
  job: MutableJobState,
  unit: MutableUnitState,
): CreateStagingUnitInput => {
  const input: {
    requestId: string;
    batchKey?: string;
    sourceBundleName?: string;
    contentType: MutableUnitState['contentType'];
    workId?: number;
    targetChapterId?: number;
    title: string;
    sortHint: number;
    suggestedMeta?: MutableUnitState['suggestedMeta'];
    files: ReadonlyArray<StagingFileEntry>;
  } = {
    requestId: unit.requestId,
    contentType: unit.contentType,
    title: unit.title,
    sortHint: unit.sortHint,
    files: [...unit.files],
  };
  if (job.batchKey !== null) {
    input.batchKey = job.batchKey;
  }
  if (job.sourceBundleName !== null) {
    input.sourceBundleName = job.sourceBundleName;
  }
  if (job.workId !== null) {
    input.workId = job.workId;
  }
  if (job.replaceChapterId !== null) {
    input.targetChapterId = job.replaceChapterId;
  }
  if (unit.suggestedMeta !== undefined) {
    input.suggestedMeta = unit.suggestedMeta;
  }
  return input;
};

const syncSealedStatusFromServer = async (
  deps: UnitRunnerDeps,
  job: MutableJobState,
  unit: MutableUnitState,
  serverStatus: Extract<StagingUnitTransportStatus, 'Ready' | 'Promoted'>,
): Promise<void> => {
  await deps.opfsStore.deleteUnit(job.namespace, unit.unitClientId).catch(() => undefined);
  unit.opfsStaged = false;
  unit.sealed = true;
  unit.needsReselect = false;
  unit.status = serverStatus === 'Promoted' ? 'promoted' : 'ready';
  await deps.commitUnitState(job, { persist: true });
};

const uploadUnitToStaging = async (
  deps: UnitRunnerDeps,
  job: MutableJobState,
  unit: MutableUnitState,
  signal: AbortSignal,
): Promise<void> => {
  let slotMap = new Map<string, StagingUnitUploadFileSlot>();
  let signedAt = deps.now();
  let serverStatus: StagingUnitTransportStatus = 'Uploading';

  const syncSlotsFromServer = (
    files: ReadonlyArray<StagingUnitUploadFileSlot>,
    timestamp: number,
  ): void => {
    signedAt = timestamp;
    slotMap = new Map(files.map((slot) => [slot.storageName, slot]));
    for (const slot of files) {
      if (slot.uploaded) {
        markFileUploaded(unit, slot.storageName);
      }
    }
  };

  if (unit.stagingUnitId !== null) {
    const existingUnitId = unit.stagingUnitId;
    const fetched = await deps.retryTransportCall(
      () => deps.transport.getStagingUnit(existingUnitId, signal),
      signal,
    );
    unit.version = fetched.version;
    serverStatus = fetched.status;
    syncSlotsFromServer(fetched.files, deps.now());

    if (serverStatus === 'Expired' || serverStatus === 'Discarded') {
      throw createExpiredStagingError();
    }
    if (serverStatus === 'Promoted' || serverStatus === 'Ready') {
      await syncSealedStatusFromServer(deps, job, unit, serverStatus);
      return;
    }
    await deps.commitUnitState(job, { persist: true });
  }

  if (!unit.opfsStaged) {
    await stageUnitToOpfs(deps, job, unit, signal);
  }

  unit.status = 'uploading';
  await deps.commitUnitState(job, { persist: false });

  if (unit.stagingUnitId === null) {
    const created = await deps.retryTransportCall(
      () => deps.transport.createStagingUnit(buildCreateStagingUnitInput(job, unit), signal),
      signal,
    );
    unit.stagingUnitId = created.id;
    unit.version = created.version;
    serverStatus = created.status;
    syncSlotsFromServer(created.files, deps.now());

    if (serverStatus === 'Expired' || serverStatus === 'Discarded') {
      throw createExpiredStagingError();
    }
    if (serverStatus === 'Promoted' || serverStatus === 'Ready') {
      await syncSealedStatusFromServer(deps, job, unit, serverStatus);
      return;
    }
    await deps.commitUnitState(job, { persist: true });
  }

  const stagingUnitId = unit.stagingUnitId;
  const unitPutController = new AbortController();
  const onParentAbort = (): void => {
    unitPutController.abort(signal.reason);
  };
  signal.addEventListener('abort', onParentAbort, { once: true });

  // 章级 single-flight 续签合并，防止 3 路并发同时命中 60s 阈值产生续签风暴。
  let refreshInFlight: Promise<void> | null = null;
  let remoteSealedStatus: Extract<StagingUnitTransportStatus, 'Ready' | 'Promoted'> | null = null;
  const readRemoteSealedStatus = (): Extract<
    StagingUnitTransportStatus,
    'Ready' | 'Promoted'
  > | null => remoteSealedStatus;

  const refreshSlotsSingleFlight = (): Promise<void> => {
    if (refreshInFlight !== null) {
      return refreshInFlight;
    }
    refreshInFlight = (async () => {
      const latest = await deps.transport.getStagingUnit(stagingUnitId, unitPutController.signal);
      unit.version = latest.version;
      serverStatus = latest.status;
      if (latest.status === 'Expired' || latest.status === 'Discarded') {
        throw createExpiredStagingError();
      }
      syncSlotsFromServer(latest.files, deps.now());
      if (latest.status === 'Ready' || latest.status === 'Promoted') {
        remoteSealedStatus = latest.status;
        for (const file of unit.files) {
          markFileUploaded(unit, file.storageName);
        }
      }
    })().finally(() => {
      refreshInFlight = null;
    });
    return refreshInFlight;
  };

  const putQueue = new PQueue({ concurrency: COS_UPLOAD_CONCURRENCY });
  const pendingFiles = unit.files.filter((file) => !unit.uploadedFileNames.has(file.storageName));
  const failureBox: { error?: { readonly value: unknown } } = {};

  const putTasks = pendingFiles.map((file) =>
    putQueue.add(async () => {
      if (isSignalAborted(unitPutController.signal) || readRemoteSealedStatus() !== null) {
        return;
      }
      try {
        const blob = await deps.opfsStore.readFile(
          job.namespace,
          unit.unitClientId,
          file.storageName,
        );
        if (blob === null) {
          unit.needsReselect = true;
          throw new UploadEngineLocalError('本地断点文件缺失，请重新选择原文件上传');
        }

        await deps.retryTransportCall(async (attemptNumber) => {
          if (isSignalAborted(unitPutController.signal)) {
            throw createAbortError(unitPutController.signal);
          }
          if (readRemoteSealedStatus() !== null || unit.uploadedFileNames.has(file.storageName)) {
            return;
          }
          if (attemptNumber > 1 || deps.now() - signedAt >= deps.signatureRefreshIntervalMs) {
            await refreshSlotsSingleFlight();
          }
          if (readRemoteSealedStatus() !== null || unit.uploadedFileNames.has(file.storageName)) {
            return;
          }

          let slot = slotMap.get(file.storageName);
          if (slot?.uploaded === true) {
            markFileUploaded(unit, file.storageName);
            return;
          }
          let uploadUrl = slot?.url ?? null;
          if (uploadUrl === null) {
            await refreshSlotsSingleFlight();
            if (readRemoteSealedStatus() !== null || unit.uploadedFileNames.has(file.storageName)) {
              return;
            }
            slot = slotMap.get(file.storageName);
            if (slot?.uploaded === true) {
              markFileUploaded(unit, file.storageName);
              return;
            }
            uploadUrl = slot?.url ?? null;
            if (uploadUrl === null) {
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
              void deps.commitUnitState(job, { persist: false });
            },
          });
        }, unitPutController.signal);

        if (isSignalAborted(unitPutController.signal) || readRemoteSealedStatus() !== null) {
          return;
        }
        markFileUploaded(unit, file.storageName);
        await deps.commitUnitState(job, { persist: true });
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
  const finalRemoteSealed = readRemoteSealedStatus();
  if (finalRemoteSealed !== null) {
    await syncSealedStatusFromServer(deps, job, unit, finalRemoteSealed);
  }
};

const sealUnit = async (
  deps: UnitRunnerDeps,
  job: MutableJobState,
  unit: MutableUnitState,
  signal: AbortSignal,
): Promise<void> => {
  const stagingUnitId = unit.stagingUnitId;
  if (stagingUnitId === null) {
    throw new UploadEngineLocalError('暂存单元标识缺失，无法执行封存');
  }

  unit.status = 'sealing';
  await deps.commitUnitState(job, { persist: false });

  const sealed = await deps.retryTransportCall(
    () => deps.transport.sealStagingUnit(stagingUnitId, signal),
    signal,
  );
  unit.version = sealed.version;
  unit.pageCount = sealed.pageCount;
  unit.wordCount = sealed.wordCount;
  unit.sealed = true;
  unit.opfsStaged = false;
  unit.status = 'ready';

  // 先持久化 sealed: true 再删 OPFS，确保两步间崩溃时仍可单调恢复至 promote。
  await deps.commitUnitState(job, { persist: true });
  await deps.opfsStore.deleteUnit(job.namespace, unit.unitClientId).catch(() => undefined);

  deps.onUnitSealed?.({
    jobId: job.jobId,
    unitClientId: unit.unitClientId,
    stagingUnitId,
    version: sealed.version,
    workId: job.workId,
    title: unit.title,
    contentType: unit.contentType,
    pageCount: sealed.pageCount,
    wordCount: sealed.wordCount,
  });
};

const promoteUnit = async (
  deps: UnitRunnerDeps,
  job: MutableJobState,
  unit: MutableUnitState,
  signal: AbortSignal,
): Promise<void> => {
  const stagingUnitId = unit.stagingUnitId;
  const version = unit.version;
  const targetWorkId = job.workId;
  if (stagingUnitId === null || version === null || targetWorkId === null) {
    throw new UploadEngineLocalError('暂存单元状态不完整，无法转正入库');
  }

  unit.status = 'promoting';
  await deps.commitUnitState(job, { persist: false });

  const hasFailedOtherUnit = job.units.some(
    (other) => other !== unit && (other.status === 'failed' || other.status === 'cancelled'),
  );
  const remainingToPromote = job.units.filter(
    (other) => other !== unit && other.status !== 'promoted',
  ).length;
  const shouldPublishWork = job.publishWork && !hasFailedOtherUnit && remainingToPromote === 0;

  const promoteInput: {
    version: number;
    workId: number;
    title: string;
    targetChapterId?: number;
    autoPublish: boolean;
    publishWork: boolean;
  } = {
    version,
    workId: targetWorkId,
    title: unit.title,
    autoPublish: job.autoPublish,
    publishWork: shouldPublishWork,
  };
  if (job.replaceChapterId !== null) {
    promoteInput.targetChapterId = job.replaceChapterId;
  }

  const promoted = await deps.retryTransportCall(
    () =>
      deps.transport.promoteStagingUnit(
        stagingUnitId,
        promoteInput satisfies PromoteStagingUnitInput,
        signal,
      ),
    signal,
  );

  unit.chapterId = promoted.chapterId;
  unit.pageCount = promoted.pageCount;
  unit.wordCount = promoted.wordCount;
  unit.published = promoted.published;
  unit.status = 'promoted';
  await deps.commitUnitState(job, { persist: true });

  deps.onUnitPromoted?.({
    jobId: job.jobId,
    unitClientId: unit.unitClientId,
    stagingUnitId,
    workId: targetWorkId,
    chapterId: promoted.chapterId,
    title: unit.title,
    contentType: unit.contentType,
    pageCount: promoted.pageCount,
    wordCount: promoted.wordCount,
    published: promoted.published,
    workPublished: promoted.workPublished,
  });
};

export const runStagingUnit = async (
  deps: UnitRunnerDeps,
  job: MutableJobState,
  unit: MutableUnitState,
  signal: AbortSignal,
): Promise<void> => {
  if (isUnitCompleted(unit, job.autoPromote)) {
    return;
  }

  if (!isUnitSealed(unit)) {
    await uploadUnitToStaging(deps, job, unit, signal);
    if (!isUnitSealed(unit)) {
      await sealUnit(deps, job, unit, signal);
    }
  }

  if (job.autoPromote && job.workId !== null && unit.status !== 'promoted') {
    await promoteUnit(deps, job, unit, signal);
  }
};
