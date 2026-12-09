import PQueue from 'p-queue';

import { isAllowedMangaExt, UPLOAD_LIMITS } from '@moelian/contracts/common';
import type { MangaAllowedExt } from '@moelian/contracts/common';

import { compareCjkNatural } from '../core/index.ts';
import { MAX_PERCENT, toBlobFromBytes } from './engine-state.ts';
import {
  DEFAULT_UPLOAD_ERROR_MESSAGE,
  sanitizeErrorMessage,
  UploadEngineLocalError,
} from './transport.ts';
import type { PutObjectInput } from './transport.ts';
import type {
  PresignedUploadObject,
  ProcessedMangaImage,
  ProcessMangaImagesOptions,
  UploadPresignedObjectsOptions,
} from './types.ts';
import type { TransportRetrier } from './unit-runner.ts';
import { detectBlobMagic } from './vfs.ts';
import type { UploadWorkerPool } from './worker-pool.ts';
import type { ProcessImageResult } from './worker-types.ts';
import {
  computeInFlightPercent,
  createAbortError,
  formatByteLimit,
  isUploadAbortError,
} from './xhr-put.ts';

const DEFAULT_PRESIGNED_UPLOAD_CONCURRENCY = 3;

export interface MangaPageHelperDeps {
  readonly putObject: (input: PutObjectInput) => Promise<void>;
  readonly retryTransportCall: TransportRetrier;
  readonly ensureWorkerPool: () => UploadWorkerPool;
  readonly workerConcurrency: number;
}

const isSignalAborted = (signal: AbortSignal): boolean => signal.aborted;

const toThrownError = (error: unknown): Error =>
  error instanceof Error ? error : new UploadEngineLocalError(String(error), { cause: error });

const sanitizeHelperError = (error: unknown, signal: AbortSignal): unknown => {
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

export const processMangaImageFiles = async (
  deps: Pick<MangaPageHelperDeps, 'ensureWorkerPool' | 'workerConcurrency'>,
  files: ReadonlyArray<File>,
  options: ProcessMangaImagesOptions | undefined,
  sessionSignal: AbortSignal,
): Promise<ReadonlyArray<ProcessedMangaImage>> => {
  if (files.length === 0) {
    return [];
  }

  const linkedSignal =
    options?.signal !== undefined
      ? AbortSignal.any([sessionSignal, options.signal])
      : sessionSignal;
  if (isSignalAborted(linkedSignal)) {
    throw createAbortError(linkedSignal);
  }

  const sortedFiles =
    files.length > 1
      ? files.toSorted((left, right) => compareCjkNatural(left.name, right.name))
      : [...files];
  const maxSizeLabel = formatByteLimit(UPLOAD_LIMITS.MAX_FILE_BYTES);

  try {
    for (const file of sortedFiles) {
      if (file.size <= 0) {
        throw new UploadEngineLocalError(`图片「${file.name}」内容不能为空`);
      }
      if (file.size > UPLOAD_LIMITS.MAX_FILE_BYTES) {
        throw new UploadEngineLocalError(`图片「${file.name}」不能超过 ${maxSizeLabel}`);
      }
    }

    const pool = deps.ensureWorkerPool();
    const queue = new PQueue({ concurrency: deps.workerConcurrency });
    const processedByIndex: Array<ProcessImageResult | undefined> = Array.from({
      length: sortedFiles.length,
    });
    const controller = new AbortController();
    const onExternalAbort = (): void => {
      controller.abort(linkedSignal.reason);
    };
    linkedSignal.addEventListener('abort', onExternalAbort, { once: true });

    let completedFiles = 0;
    const failureState: { error?: Error } = {};

    const tasks = sortedFiles.map((file, index) =>
      queue.add(async () => {
        if (isSignalAborted(controller.signal)) {
          return;
        }
        try {
          const magic = await detectBlobMagic(file);
          if (magic === null || !isAllowedMangaExt(magic.ext)) {
            throw new UploadEngineLocalError(
              `图片「${file.name}」格式不受支持，仅支持 WebP、PNG、JPG、BMP、AVIF`,
            );
          }
          if (isSignalAborted(controller.signal)) {
            return;
          }
          const bytes = new Uint8Array(await file.arrayBuffer());
          if (isSignalAborted(controller.signal)) {
            return;
          }
          processedByIndex[index] = await pool.processImage({
            bytes,
            fileName: file.name,
            scope: 'manga',
            encodeWebp: true,
            allowSlicing: true,
            maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
          });
          completedFiles += 1;
          options?.onProgress?.({
            completedFiles,
            totalFiles: sortedFiles.length,
          });
        } catch (error: unknown) {
          if (failureState.error === undefined) {
            failureState.error = toThrownError(error);
            controller.abort(failureState.error);
          }
        }
      }),
    );

    try {
      await Promise.all(tasks);
    } finally {
      linkedSignal.removeEventListener('abort', onExternalAbort);
    }

    if (isSignalAborted(linkedSignal)) {
      throw createAbortError(linkedSignal);
    }
    if (failureState.error !== undefined) {
      throw failureState.error;
    }

    const output: Array<ProcessedMangaImage> = [];
    for (let index = 0; index < sortedFiles.length; index += 1) {
      const sourceFile = sortedFiles[index];
      const processed = processedByIndex[index];
      if (!sourceFile || !processed) {
        continue;
      }
      const sliceTotal = processed.slices.length;
      for (let sliceIndex = 0; sliceIndex < sliceTotal; sliceIndex += 1) {
        const slice = processed.slices[sliceIndex];
        if (!slice || !isAllowedMangaExt(slice.ext)) {
          throw new UploadEngineLocalError(`图片「${sourceFile.name}」转码输出格式异常`);
        }
        const ext: MangaAllowedExt = slice.ext;
        const blob = toBlobFromBytes(slice.bytes, slice.mimeType);
        if (blob.size > UPLOAD_LIMITS.MAX_FILE_BYTES) {
          throw new UploadEngineLocalError(
            `图片「${sourceFile.name}」转码后仍超过 ${maxSizeLabel}`,
          );
        }
        output.push({
          originalName:
            sliceTotal > 1
              ? `${sourceFile.name} (${sliceIndex + 1}/${sliceTotal})`
              : sourceFile.name,
          blob,
          ext,
          mimeType: slice.mimeType,
          size: blob.size,
          width: slice.width,
          height: slice.height,
        });
      }
    }

    return output;
  } catch (error: unknown) {
    throw sanitizeHelperError(error, linkedSignal);
  }
};

export const uploadPresignedObjectBatch = async (
  deps: Pick<MangaPageHelperDeps, 'putObject' | 'retryTransportCall'>,
  items: ReadonlyArray<PresignedUploadObject>,
  options: UploadPresignedObjectsOptions | undefined,
  sessionSignal: AbortSignal,
): Promise<void> => {
  if (items.length === 0) {
    options?.onProgress?.(MAX_PERCENT);
    return;
  }

  const linkedSignal =
    options?.signal !== undefined
      ? AbortSignal.any([sessionSignal, options.signal])
      : sessionSignal;
  if (isSignalAborted(linkedSignal)) {
    throw createAbortError(linkedSignal);
  }

  const totalBytes = items.reduce((sum, item) => sum + item.blob.size, 0);
  const loadedByIndex = Array.from<number>({ length: items.length }).fill(0);
  const emitProgress = (): void => {
    const loaded = loadedByIndex.reduce((sum, value) => sum + value, 0);
    options?.onProgress?.(computeInFlightPercent(loaded, totalBytes));
  };

  const controller = new AbortController();
  const onExternalAbort = (): void => {
    controller.abort(linkedSignal.reason);
  };
  linkedSignal.addEventListener('abort', onExternalAbort, { once: true });

  const queue = new PQueue({
    concurrency: options?.concurrency ?? DEFAULT_PRESIGNED_UPLOAD_CONCURRENCY,
  });
  const failureState: { error?: Error } = {};

  try {
    const tasks = items.map((item, index) =>
      queue.add(async () => {
        if (isSignalAborted(controller.signal)) {
          return;
        }
        try {
          await deps.retryTransportCall(
            () =>
              deps.putObject({
                url: item.url,
                blob: item.blob,
                contentType: item.contentType,
                signal: controller.signal,
                onProgress: ({ loaded }) => {
                  loadedByIndex[index] = Math.min(item.blob.size, loaded);
                  emitProgress();
                },
              }),
            controller.signal,
          );
          loadedByIndex[index] = item.blob.size;
          emitProgress();
        } catch (error: unknown) {
          if (failureState.error === undefined) {
            failureState.error = toThrownError(error);
            controller.abort(failureState.error);
          }
        }
      }),
    );

    await Promise.all(tasks);

    if (isSignalAborted(linkedSignal)) {
      throw createAbortError(linkedSignal);
    }
    if (failureState.error !== undefined) {
      throw failureState.error;
    }

    options?.onProgress?.(MAX_PERCENT);
  } catch (error: unknown) {
    throw sanitizeHelperError(error, linkedSignal);
  } finally {
    linkedSignal.removeEventListener('abort', onExternalAbort);
  }
};
