import PQueue from 'p-queue';

import { isAllowedMangaExt, UPLOAD_LIMITS } from '@moelian/contracts/common';
import type { MangaAllowedExt, StagingFileEntry } from '@moelian/contracts/common';

import { compareCjkNatural, detectSuspiciousTailPage } from '../core/index.ts';
import { resolveStorageContentType } from '../core/mime.ts';
import { MAX_PERCENT, toBlobFromBytes } from './engine-state.ts';
import {
  DEFAULT_UPLOAD_ERROR_MESSAGE,
  sanitizeErrorMessage,
  UploadEngineLocalError,
} from './transport.ts';
import type { PutObjectInput, UploadTransport } from './transport.ts';
import type {
  AppendStagingPagesOptions,
  AppendStagingPagesResult,
  UploadInputSource,
} from './types.ts';
import type { TransportRetrier } from './unit-runner.ts';
import {
  collectInputFiles,
  isArchiveExt,
  isUnsupportedArchiveExt,
  validateInputFileMagic,
} from './vfs.ts';
import type { UploadWorkerPool } from './worker-pool.ts';
import type { ProcessImageResult } from './worker-types.ts';
import { createAbortError, formatByteLimit, isUploadAbortError } from './xhr-put.ts';

const APPEND_UPLOAD_CONCURRENCY = 3;
const PROCESS_WEIGHT_PERCENT = 35;
const UPLOAD_WEIGHT_PERCENT = 60;
const COMMIT_START_PERCENT = PROCESS_WEIGHT_PERCENT + UPLOAD_WEIGHT_PERCENT;

export interface PageAppenderDeps {
  readonly transport: UploadTransport;
  readonly putObject: (input: PutObjectInput) => Promise<void>;
  readonly retryTransportCall: TransportRetrier;
  readonly ensureWorkerPool: () => UploadWorkerPool;
  readonly workerConcurrency: number;
}

interface PreparedAppendSlice {
  readonly ext: MangaAllowedExt;
  readonly blob: Blob;
  readonly originalName: string;
  readonly width: number;
  readonly height: number;
  readonly flaggedReason?: string;
}

const isSignalAborted = (signal: AbortSignal): boolean => signal.aborted;

const sanitizeThrownAppendError = (error: unknown, signal: AbortSignal): unknown => {
  if (isUploadAbortError(error, signal)) {
    return error;
  }
  if (error instanceof Error) {
    const cleaned = sanitizeErrorMessage(error.message);
    if (cleaned !== error.message) {
      return new UploadEngineLocalError(cleaned || DEFAULT_UPLOAD_ERROR_MESSAGE, { cause: error });
    }
  }
  return error;
};

export const appendStagingUnitPages = async (
  deps: PageAppenderDeps,
  unitId: string,
  input: UploadInputSource,
  options: AppendStagingPagesOptions,
  sessionSignal: AbortSignal,
): Promise<AppendStagingPagesResult> => {
  // 必须在首个 await 之前同步启动采集，避免 DragEvent 的 DataTransfer 跨微任务被浏览器清空。
  const collectedPromise = collectInputFiles(input);
  const linkedSignal =
    options.signal !== undefined ? AbortSignal.any([sessionSignal, options.signal]) : sessionSignal;

  try {
    const collected = await collectedPromise;
    if (isSignalAborted(linkedSignal)) {
      throw createAbortError(linkedSignal);
    }

    if (collected.errors.length > 0) {
      throw new UploadEngineLocalError(collected.errors[0]?.message ?? '输入文件校验未通过');
    }
    if (collected.files.length === 0) {
      throw new UploadEngineLocalError('未检测到可补入的有效图片文件');
    }

    for (const file of collected.files) {
      if (isArchiveExt(file.ext) || isUnsupportedArchiveExt(file.ext)) {
        throw new UploadEngineLocalError('原地补页仅支持图片文件，导入压缩包请拖入左侧收稿队列');
      }
      if (file.relativePath.includes('/')) {
        throw new UploadEngineLocalError('原地补页仅支持图片文件，导入文件夹请拖入左侧收稿队列');
      }
      if (!isAllowedMangaExt(file.ext)) {
        throw new UploadEngineLocalError(
          `原地补页仅支持漫画图片格式（WebP / PNG / JPG / BMP / AVIF）：${file.name}`,
        );
      }
    }

    const magicResults = await Promise.all(
      collected.files.map((file) => validateInputFileMagic(file, 'manga')),
    );
    const firstMagicError = magicResults.find((issue) => issue !== null);
    if (firstMagicError !== undefined) {
      throw new UploadEngineLocalError(firstMagicError.message);
    }
    if (isSignalAborted(linkedSignal)) {
      throw createAbortError(linkedSignal);
    }

    const sortedFiles = [...collected.files].toSorted((left, right) =>
      compareCjkNatural(left.name, right.name),
    );
    const existingCount = options.existingFileCount ?? 0;
    if (existingCount + sortedFiles.length > UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER) {
      throw new UploadEngineLocalError(
        `补页后单章文件数超过上限（最多 ${UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER} 个）`,
      );
    }

    options.onProgress?.({
      phase: 'processing',
      completedFiles: 0,
      totalFiles: sortedFiles.length,
      percent: 0,
    });

    const pool = deps.ensureWorkerPool();
    const processedByIndex: Array<ProcessImageResult | undefined> = Array.from({
      length: sortedFiles.length,
    });
    let processedCount = 0;
    const processQueue = new PQueue({ concurrency: deps.workerConcurrency });

    await Promise.all(
      sortedFiles.map((file, idx) =>
        processQueue.add(async () => {
          if (isSignalAborted(linkedSignal)) {
            return;
          }
          const rawBytes = new Uint8Array(await file.file.arrayBuffer());
          if (isSignalAborted(linkedSignal)) {
            return;
          }
          processedByIndex[idx] = await pool.processImage({
            bytes: rawBytes,
            fileName: file.name,
            scope: 'manga',
            encodeWebp: true,
            allowSlicing: true,
            maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
          });
          processedCount += 1;
          options.onProgress?.({
            phase: 'processing',
            completedFiles: processedCount,
            totalFiles: sortedFiles.length,
            percent: Math.round((processedCount / sortedFiles.length) * PROCESS_WEIGHT_PERCENT),
          });
        }),
      ),
    );
    if (isSignalAborted(linkedSignal)) {
      throw createAbortError(linkedSignal);
    }

    const preparedSlices: Array<PreparedAppendSlice> = [];
    const maxFileSizeLabel = formatByteLimit(UPLOAD_LIMITS.MAX_FILE_BYTES);
    const projectedTotalPages = existingCount + sortedFiles.length;

    for (let idx = 0; idx < sortedFiles.length; idx += 1) {
      const sourceFile = sortedFiles[idx];
      const processed = processedByIndex[idx];
      if (!sourceFile || !processed) {
        continue;
      }
      const tailResult = detectSuspiciousTailPage(sourceFile.name, {
        totalPages: projectedTotalPages,
      });
      for (const slice of processed.slices) {
        if (!isAllowedMangaExt(slice.ext)) {
          throw new UploadEngineLocalError(`图片转码输出格式异常：${sourceFile.name}`);
        }
        if (slice.bytes.byteLength > UPLOAD_LIMITS.MAX_FILE_BYTES) {
          throw new UploadEngineLocalError(
            `转码后图片 ${sourceFile.name} 超过 ${maxFileSizeLabel} 上限`,
          );
        }
        preparedSlices.push({
          ext: slice.ext,
          blob: toBlobFromBytes(slice.bytes, slice.mimeType),
          originalName: sourceFile.name,
          width: slice.width,
          height: slice.height,
          flaggedReason: tailResult.flaggedReason,
        });
      }
    }

    if (preparedSlices.length === 0) {
      throw new UploadEngineLocalError('未生成可上传的有效图片页面');
    }
    if (existingCount + preparedSlices.length > UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER) {
      throw new UploadEngineLocalError(
        `切片补页后单章文件数超过上限（最多 ${UPLOAD_LIMITS.MAX_FILES_PER_CHAPTER} 个）`,
      );
    }

    let effectiveVersion = options.version;
    if (options.beforePresign !== undefined) {
      const nextVersion = await options.beforePresign();
      if (nextVersion === null) {
        throw createAbortError('补页已取消');
      }
      effectiveVersion = nextVersion;
    }
    if (isSignalAborted(linkedSignal)) {
      throw createAbortError(linkedSignal);
    }

    const presigned = await deps.retryTransportCall(
      () =>
        deps.transport.presignAppendStagingFiles(
          unitId,
          {
            version: effectiveVersion,
            files: preparedSlices.map((slice) => ({
              ext: slice.ext,
              size: slice.blob.size,
            })),
          },
          linkedSignal,
        ),
      linkedSignal,
    );
    if (presigned.files.length !== preparedSlices.length) {
      throw new UploadEngineLocalError('服务端签发的补页槽位数与待传页面不匹配');
    }

    const totalUploadBytes = preparedSlices.reduce((sum, slice) => sum + slice.blob.size, 0);
    const loadedByIndex = Array.from<number>({ length: preparedSlices.length }).fill(0);
    let uploadedFilesCount = 0;

    const emitUploadProgress = (): void => {
      const loadedTotal = loadedByIndex.reduce((sum, bytes) => sum + bytes, 0);
      const ratio = totalUploadBytes > 0 ? Math.min(1, loadedTotal / totalUploadBytes) : 1;
      options.onProgress?.({
        phase: 'uploading',
        completedFiles: uploadedFilesCount,
        totalFiles: preparedSlices.length,
        percent: Math.min(
          COMMIT_START_PERCENT,
          PROCESS_WEIGHT_PERCENT + Math.round(ratio * UPLOAD_WEIGHT_PERCENT),
        ),
      });
    };
    emitUploadProgress();

    const uploadQueue = new PQueue({ concurrency: APPEND_UPLOAD_CONCURRENCY });
    await Promise.all(
      preparedSlices.map((slice, idx) =>
        uploadQueue.add(async () => {
          if (isSignalAborted(linkedSignal)) {
            return;
          }
          const slot = presigned.files[idx];
          if (!slot || slot.url === null) {
            throw new UploadEngineLocalError('缺少补页直传链接，请稍后重试');
          }
          const uploadUrl = slot.url;
          const contentType = resolveStorageContentType(slot.storageName);

          await deps.retryTransportCall(
            () =>
              deps.putObject({
                url: uploadUrl,
                blob: slice.blob,
                contentType,
                signal: linkedSignal,
                onProgress: ({ loaded }) => {
                  loadedByIndex[idx] = Math.min(slice.blob.size, loaded);
                  emitUploadProgress();
                },
              }),
            linkedSignal,
          );

          loadedByIndex[idx] = slice.blob.size;
          uploadedFilesCount += 1;
          emitUploadProgress();
        }),
      ),
    );
    if (isSignalAborted(linkedSignal)) {
      throw createAbortError(linkedSignal);
    }

    options.onProgress?.({
      phase: 'committing',
      completedFiles: preparedSlices.length,
      totalFiles: preparedSlices.length,
      percent: COMMIT_START_PERCENT,
    });

    const manifestEntries: Array<StagingFileEntry> = preparedSlices.map((slice, idx) => {
      const slot = presigned.files[idx];
      if (!slot) {
        throw new UploadEngineLocalError('缺少补页文件元数据');
      }
      const entry: {
        fileId: string;
        storageName: string;
        originalName: string;
        size: number;
        width?: number;
        height?: number;
        kept: boolean;
        flaggedReason?: string;
      } = {
        fileId: slot.fileId,
        storageName: slot.storageName,
        originalName: slice.originalName,
        size: slice.blob.size,
        kept: true,
      };
      if (slice.width > 0) {
        entry.width = slice.width;
      }
      if (slice.height > 0) {
        entry.height = slice.height;
      }
      if (slice.flaggedReason !== undefined) {
        entry.flaggedReason = slice.flaggedReason;
      }
      return entry;
    });

    const committed = await deps.retryTransportCall(
      () =>
        deps.transport.commitAppendStagingFiles(
          unitId,
          {
            version: effectiveVersion,
            files: manifestEntries,
          },
          linkedSignal,
        ),
      linkedSignal,
    );

    options.onProgress?.({
      phase: 'committing',
      completedFiles: preparedSlices.length,
      totalFiles: preparedSlices.length,
      percent: MAX_PERCENT,
    });

    return {
      unitId: committed.id,
      version: committed.version,
      pageCount: committed.pageCount,
      appendedCount: manifestEntries.length,
      appendedFileIds: manifestEntries.map((entry) => entry.fileId),
      flaggedCount: manifestEntries.filter((entry) => entry.flaggedReason !== undefined).length,
      skippedZeroByteCount: collected.warnings.length,
    };
  } catch (error: unknown) {
    throw sanitizeThrownAppendError(error, linkedSignal);
  }
};
