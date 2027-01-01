import PQueue from 'p-queue';

import type { MangaAllowedExt } from '@moelian/contracts/common';
import { isAllowedMangaExt, UPLOAD_LIMITS } from '@moelian/contracts/common';

import { detectBlobMagic } from '../../core/file-magic.ts';
import { compareNatural } from '../../core/file-names.ts';
import {
  computeInFlightPercent,
  formatByteLimit,
  isSignalAborted,
  MAX_PERCENT,
} from '../../core/upload-utils.ts';
import type { UploadWorkerPool } from '../media/worker-pool.ts';
import type { ProcessImageResult } from '../media/worker-types.ts';
import { createAbortError } from '../shared/abort.ts';
import { toBlobFromBytes } from '../shared/bytes.ts';
import { sanitizeClientError, toThrownError, UploadEngineLocalError } from '../shared/errors.ts';
import type { PutObjectInput, TransportRetrier } from '../transport/transport.ts';
import type {
  PresignedUploadObject,
  ProcessedMangaImage,
  ProcessMangaImagesOptions,
  UploadPresignedObjectsOptions,
} from '../types.ts';

const DEFAULT_PRESIGNED_UPLOAD_CONCURRENCY = 3;

export interface MangaPageHelperDeps {
  putObject: (input: PutObjectInput) => Promise<void>;
  retryTransportCall: TransportRetrier;
  ensureWorkerPool: () => UploadWorkerPool;
  workerConcurrency: number;
}

const runFailFastBatch = async <TItem>(
  items: Array<TItem>,
  concurrency: number,
  linkedSignal: AbortSignal,
  worker: (item: TItem, index: number, batchSignal: AbortSignal) => Promise<void>,
): Promise<void> => {
  const controller = new AbortController();
  const onExternalAbort = (): void => {
    controller.abort(linkedSignal.reason);
  };
  linkedSignal.addEventListener('abort', onExternalAbort, { once: true });

  const queue = new PQueue({ concurrency });
  const failureState: { error?: Error } = {};

  const tasks = items.map((item, index) =>
    queue.add(async () => {
      if (isSignalAborted(controller.signal)) {
        return;
      }
      try {
        await worker(item, index, controller.signal);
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
};

export const processMangaImageFiles = async (
  deps: Pick<MangaPageHelperDeps, 'ensureWorkerPool' | 'workerConcurrency'>,
  files: Array<File>,
  options: ProcessMangaImagesOptions | undefined,
  sessionSignal: AbortSignal,
): Promise<Array<ProcessedMangaImage>> => {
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
      ? files.toSorted((left, right) => compareNatural(left.name, right.name))
      : files;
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
    const processedByIndex: Array<ProcessImageResult | undefined> = Array.from({
      length: sortedFiles.length,
    });
    let completedFiles = 0;

    await runFailFastBatch(
      sortedFiles,
      deps.workerConcurrency,
      linkedSignal,
      async (file, index, batchSignal) => {
        const magic = await detectBlobMagic(file);
        if (magic === null || !isAllowedMangaExt(magic.ext)) {
          throw new UploadEngineLocalError(
            `图片「${file.name}」格式不受支持，仅支持 WebP、PNG、JPG、BMP、AVIF`,
          );
        }
        if (isSignalAborted(batchSignal)) {
          return;
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (isSignalAborted(batchSignal)) {
          return;
        }
        processedByIndex[index] = await pool.processImage({
          bytes,
          fileName: file.name,
          scope: 'manga',
          profile: 'mangaPage',
          allowSlicing: true,
          maxOutputBytes: UPLOAD_LIMITS.MAX_FILE_BYTES,
        });
        completedFiles += 1;
        options?.onProgress?.({
          completedFiles,
          totalFiles: sortedFiles.length,
        });
      },
    );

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
    throw sanitizeClientError(error, linkedSignal);
  }
};

export const uploadPresignedObjectBatch = async (
  deps: Pick<MangaPageHelperDeps, 'putObject' | 'retryTransportCall'>,
  items: Array<PresignedUploadObject>,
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

  try {
    await runFailFastBatch(
      items,
      options?.concurrency ?? DEFAULT_PRESIGNED_UPLOAD_CONCURRENCY,
      linkedSignal,
      async (item, index, batchSignal) => {
        await deps.retryTransportCall(
          () =>
            deps.putObject({
              url: item.url,
              blob: item.blob,
              contentType: item.contentType,
              signal: batchSignal,
              onProgress: ({ loaded }) => {
                loadedByIndex[index] = Math.min(item.blob.size, loaded);
                emitProgress();
              },
            }),
          batchSignal,
        );
        loadedByIndex[index] = item.blob.size;
        emitProgress();
      },
    );

    options?.onProgress?.(MAX_PERCENT);
  } catch (error: unknown) {
    throw sanitizeClientError(error, linkedSignal);
  }
};
